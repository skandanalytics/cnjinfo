import uuid

from django.conf import settings
from django.core.mail import send_mail
from django.db import IntegrityError, transaction
from django.db.models import Count, ProtectedError, Q
from django.http import HttpResponse
from django.utils import timezone
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

# pyrefly: ignore[missing-import]
from apps.accounts.mixins import AuditedMixin
# pyrefly: ignore[missing-import]
from apps.accounts.permissions import IsAdminLevel, IsOwnerLevel, IsStaffMember, IsSuperAdmin, StaffReadAdminWrite
# pyrefly: ignore[missing-import]
from apps.accounts.scoping import BranchScopedMixin, allowed_branch_id
# pyrefly: ignore[missing-import]
from apps.accounts.services import client_ip, send_account_created_email
# pyrefly: ignore[missing-import]
from apps.orders.models import Order
# pyrefly: ignore[missing-import]
from apps.realtime.mixins import CatalogBroadcastMixin
# pyrefly: ignore[missing-import]
from apps.realtime.publish import publish_catalog_event

from .models import Branch, DiningTable, TableView, qr_ordering_enabled
from .qr import render_png
from .serializers import BranchSerializer, TableSerializer, TableViewSerializer
from .services import BranchDeleteError, delete_branch


class BranchViewSet(CatalogBroadcastMixin, AuditedMixin, viewsets.ModelViewSet):
    catalog_resource = "branch"
    """Create/delete: owner-level staff only. Edit: admin-level. Read: staff (own branch only if limited).
    DELETE removes the branch and its configuration (see branches.services); orders and bills are kept.
    If the deleted branch is primary, another surviving branch is promoted automatically."""

    audit_entity = "Branch"
    queryset = Branch.objects.all().order_by("name")
    serializer_class = BranchSerializer
    filterset_fields = ["is_active"]
    search_fields = ["name", "code", "address", "city", "email", "manager_name"]

    def get_permissions(self):
        if self.action in ("create", "destroy"):
            return [IsSuperAdmin()]
        if self.action in ("update", "partial_update"):
            return [IsAdminLevel()]
        return [IsStaffMember()]

    def get_queryset(self):
        qs = super().get_queryset().annotate(
            tables_count=Count("tables", filter=Q(tables__is_active=True)))
        try:
            allowed = allowed_branch_id(self.request.user)
        except LookupError:
            return qs.none()
        return qs if allowed is None else qs.filter(pk=allowed)

    def _branch_of(self, obj):
        return obj

    def perform_create(self, serializer):
        branch = serializer.save()
        recipients = []
        if branch.email:
            recipients.append(branch.email)
        user_email = getattr(self.request.user, "email", None)
        if user_email and user_email not in recipients:
            recipients.append(user_email)
        if not recipients:
            return
        branch_name = branch.name
        branch_code = branch.code
        manager_name = branch.manager_name or branch.name
        transaction.on_commit(
            lambda: [
                send_account_created_email(
                    recipient_email=addr,
                    account_type="Branch",
                    recipient_name=manager_name,
                    identifier=branch_code,
                    branch_name=branch_name,
                )
                for addr in recipients
            ]
        )

    def destroy(self, request, *args, **kwargs):
        branch = self.get_object()
        replacement = request.query_params.get("replacement_primary") or request.data.get("replacement_primary")
        try:
            replacement_id = int(replacement) if replacement not in (None, "") else None
        except (TypeError, ValueError):
            return Response({"replacement_primary": ["Must be a branch id."]}, status=status.HTTP_400_BAD_REQUEST)
        try:
            summary = delete_branch(branch.pk, request.user, replacement_id, client_ip(request))
        except BranchDeleteError as exc:
            return Response({"detail": exc.detail, "code": exc.code}, status=exc.http_status)
        except (IntegrityError, ProtectedError):
            return Response(
                {"detail": "This branch could not be deleted because related records are still in use. "
                           "Complete or cancel in-progress orders and try again.",
                 "code": "constraint"},
                status=status.HTTP_409_CONFLICT,
            )
        except Exception:
            return Response(
                {"detail": "This branch could not be deleted. Complete or cancel in-progress orders and try again.",
                 "code": "delete_failed"},
                status=status.HTTP_409_CONFLICT,
            )
        return Response({"detail": "Branch deleted.", "deleted": True, "summary": summary})


class TableViewSet(CatalogBroadcastMixin, AuditedMixin, BranchScopedMixin, viewsets.ModelViewSet):
    catalog_resource = "table"
    audit_entity = "Table"
    queryset = DiningTable.objects.select_related("branch").order_by("branch_id", "table_number")
    serializer_class = TableSerializer
    permission_classes = [StaffReadAdminWrite]
    filterset_fields = ["branch", "status", "is_active", "qr_is_active"]
    search_fields = ["table_number", "location"]

    def get_queryset(self):
        return super().get_queryset()

    def _sync_idle_occupied_tables(self, qs):
        occupied_qs = qs.filter(status=DiningTable.Status.OCCUPIED)
        occupied_ids = list(occupied_qs.values_list("id", flat=True))
        if not occupied_ids:
            return
        blocking_orders = Order.objects.exclude(status=Order.Status.CANCELLED).filter(
            Q(status__in=Order.ACTIVE_STATUSES) | ~Q(payment_status=Order.PaymentStatus.PAID)
        ).filter(
            Q(table_id__in=occupied_ids)
            | Q(parent_order__table_id__in=occupied_ids, order_type=Order.Type.DINE_IN)
        )
        direct_ids = set(blocking_orders.filter(table__isnull=False).values_list("table_id", flat=True))
        child_dinein_ids = set(
            blocking_orders.filter(
                parent_order__table__isnull=False,
                order_type=Order.Type.DINE_IN,
            ).values_list("parent_order__table_id", flat=True)
        )
        blocking_table_ids = direct_ids | child_dinein_ids
        idle_ids = [tid for tid in occupied_ids if tid not in blocking_table_ids]
        if idle_ids:
            DiningTable.objects.filter(id__in=idle_ids, status=DiningTable.Status.OCCUPIED).update(
                status=DiningTable.Status.AVAILABLE
            )

    def list(self, request, *args, **kwargs):
        try:
            self._sync_idle_occupied_tables(self.filter_queryset(self.get_queryset()))
        except Exception:
            pass
        return super().list(request, *args, **kwargs)

    def _table_occupant_filter(self, table):
        """Direct orders on this table plus Dine-In continuations sharing the parent table."""
        return Q(table=table) | (Q(parent_order__table=table) & Q(order_type=Order.Type.DINE_IN))

    def _active_orders(self, table):
        return Order.objects.filter(
            self._table_occupant_filter(table),
            status__in=Order.ACTIVE_STATUSES,
        ).exists()

    def _unpaid_orders(self, table):
        return Order.objects.filter(
            self._table_occupant_filter(table),
        ).exclude(status=Order.Status.CANCELLED).exclude(payment_status=Order.PaymentStatus.PAID).exists()

    def destroy(self, request, *args, **kwargs):
        """Deletes the table. Past orders keep their table label; an unfinished order blocks deletion."""
        table = self.get_object()
        if self._active_orders(table):
            return Response({"detail": "This table has an order that is still in progress. Complete or cancel it "
                                       "before deleting the table.", "code": "active_orders"},
                            status=status.HTTP_409_CONFLICT)
        with transaction.atomic():
            Order.objects.filter(table=table, table_label="").update(table_label=table.table_number)
            self.audit("delete", table)
            branch_id = table.branch_id
            table.delete()
        publish_catalog_event(branch_id, "table", "deleted")
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=True, methods=["post"], url_path="set-status", permission_classes=[IsStaffMember])
    def set_status(self, request, pk=None):
        """Lifecycle: AVAILABLE -> RESERVED -> OCCUPIED -> AVAILABLE (manual vacate). Any active staff of the branch."""
        new = request.data.get("status")
        if new not in DiningTable.Status.values:
            return Response({"status": [f"Must be one of {DiningTable.Status.values}."]}, status=400)
        with transaction.atomic():
            table = DiningTable.objects.select_for_update().get(pk=self.get_object().pk)
            if not table.is_active:
                return Response({"detail": "Table is inactive."}, status=status.HTTP_409_CONFLICT)
            cur = table.status
            S = DiningTable.Status
            allowed = {S.AVAILABLE: {S.RESERVED, S.OCCUPIED}, S.RESERVED: {S.OCCUPIED, S.AVAILABLE},
                       S.OCCUPIED: {S.AVAILABLE}}
            if new == cur:
                return Response(self.get_serializer(table).data)
            if new not in allowed[cur]:
                return Response({"detail": f"Cannot change a table from {cur} to {new}."}, status=409)
            force = bool(request.data.get("force"))
            if new == S.AVAILABLE:
                has_unpaid = self._unpaid_orders(table)
                has_active = self._active_orders(table)
                if has_unpaid or has_active:
                    if not force:
                        if has_unpaid:
                            return Response({
                                "detail": "Table has unpaid orders and cannot be vacated until payment is settled.",
                                "code": "unpaid_orders",
                                "table_id": table.id,
                                "table_number": table.table_number,
                            }, status=409)
                        return Response({
                            "detail": "Table has unfinished orders and cannot be vacated yet.",
                            "code": "unfinished_orders",
                            "table_id": table.id,
                            "table_number": table.table_number,
                        }, status=409)
                    if not IsAdminLevel().has_permission(request, self):
                        return Response({
                            "detail": "Only administrators can force-vacate a table with active or unpaid orders.",
                            "code": "admin_only_force_vacate",
                        }, status=status.HTTP_403_FORBIDDEN)
            table.status = new
            table.save(update_fields=["status", "updated_at"])
        self.audit("set_status", table, {
            "from": cur,
            "to": new,
            **({"forced": True} if force else {}),
        })
        # pyrefly: ignore[missing-import]
        from apps.realtime.publish import publish_catalog_event
        publish_catalog_event(table.branch_id, "table", "updated")
        return Response(self.get_serializer(table).data)

    @action(detail=True, methods=["post"], url_path="clean", permission_classes=[IsStaffMember])
    def clean(self, request, pk=None):
        """Mark table as cleaned / cleared, resetting status to AVAILABLE immediately.
        REQ-16: Table Cleaned persistence and order completion guard."""
        from django.utils import timezone
        from django.db import models
        # pyrefly: ignore[missing-import]
        from apps.orders.models import Order, OrderStatusHistory
        table = self.get_object()
        order_id = request.data.get("order_id") if isinstance(request.data, dict) else None
        with transaction.atomic():
            table = DiningTable.objects.select_for_update().get(pk=table.pk)
            cur = table.status

            if order_id is not None:
                target_order = (
                    Order.objects.select_for_update()
                    .filter(pk=order_id)
                    .filter(models.Q(table=table) | models.Q(parent_order__table=table))
                    .first()
                )
                if target_order is None:
                    return Response(
                        {"detail": "Order not found for this table.", "code": "order_not_found"},
                        status=status.HTTP_404_NOT_FOUND,
                    )
                if target_order.status in (Order.Status.PENDING, Order.Status.PREPARING, Order.Status.READY):
                    return Response(
                        {"detail": "Cannot clean table while this order is still preparing or ready to serve.", "code": "orders_incomplete"},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                paid_statuses = (Order.PaymentStatus.PAID, "COUNTER_PAID")
                is_target_paid = (
                    target_order.payment_status in paid_statuses
                    or target_order.payments.filter(status="SUCCESS").exists()
                    or (
                        target_order.parent_order_id is not None
                        and (
                            target_order.parent_order.payment_status in paid_statuses
                            or target_order.parent_order.payments.filter(status="SUCCESS").exists()
                        )
                    )
                )
                if not is_target_paid:
                    return Response(
                        {"detail": "Cannot clean table while order is unpaid. Please settle payment first.", "code": "unpaid_orders"},
                        status=status.HTTP_400_BAD_REQUEST,
                    )

                if target_order.status == Order.Status.SERVED:
                    prev_st = target_order.status
                    target_order.status = Order.Status.COMPLETED
                    if not target_order.completed_at:
                        target_order.completed_at = timezone.now()
                    target_order.save(update_fields=["status", "completed_at", "updated_at"])
                    OrderStatusHistory.objects.create(
                        order=target_order,
                        from_status=prev_st,
                        to_status=Order.Status.COMPLETED,
                        note="Session closed and table cleaned",
                        changed_by=request.user,
                    )
                    try:
                        from apps.billing.services import ensure_final_invoice
                        ensure_final_invoice(target_order.parent_order if target_order.parent_order_id else target_order)
                    except Exception:
                        pass
                else:
                    already_cleaned = OrderStatusHistory.objects.filter(
                        order=target_order,
                        note__in=["Order table marked cleaned", "Session closed and table cleaned"],
                    ).exists()
                    if not already_cleaned:
                        OrderStatusHistory.objects.create(
                            order=target_order,
                            from_status=target_order.status,
                            to_status=target_order.status,
                            note="Order table marked cleaned",
                            changed_by=request.user,
                        )

                from apps.realtime.publish import publish_order_event
                try:
                    publish_order_event(target_order)
                except Exception:
                    pass

                other_in_progress = (
                    Order.objects.filter(
                        self._table_occupant_filter(table),
                        status__in=[Order.Status.PENDING, Order.Status.PREPARING, Order.Status.READY],
                    )
                    .exclude(pk=target_order.pk)
                    .exists()
                )
                other_unpaid = self._unpaid_orders(table)
                if not other_in_progress and not other_unpaid and table.status != DiningTable.Status.AVAILABLE:
                    table.status = DiningTable.Status.AVAILABLE
                    table.save(update_fields=["status", "updated_at"])

                self.audit("clean_table", table, {"from": cur, "to": table.status, "order_id": target_order.id})
                from apps.realtime.publish import publish_catalog_event
                publish_catalog_event(table.branch_id, "table", "updated")
                return Response(self.get_serializer(table).data)

            # 1. Guard: Check if any order for this table is still in progress (PENDING, PREPARING, READY)
            in_progress = Order.objects.filter(
                self._table_occupant_filter(table),
                status__in=[Order.Status.PENDING, Order.Status.PREPARING, Order.Status.READY]
            )
            if in_progress.exists():
                return Response(
                    {"detail": "Cannot clean table while orders are still preparing or ready to serve.", "code": "orders_incomplete"},
                    status=status.HTTP_400_BAD_REQUEST
                )

            # 2. Guard: Check if any non-cancelled order for this table is still unpaid
            if self._unpaid_orders(table):
                return Response(
                    {"detail": "Cannot clean table while orders are unpaid. Please settle payment first.", "code": "unpaid_orders"},
                    status=status.HTTP_400_BAD_REQUEST
                )

            # 3. Complete any remaining SERVED orders for this table session and ensure final invoice
            served_orders = Order.objects.filter(
                self._table_occupant_filter(table),
                status=Order.Status.SERVED
            )
            for ord_obj in served_orders:
                prev_st = ord_obj.status
                ord_obj.status = Order.Status.COMPLETED
                if not ord_obj.completed_at:
                    ord_obj.completed_at = timezone.now()
                ord_obj.save(update_fields=["status", "completed_at", "updated_at"])
                OrderStatusHistory.objects.create(
                    order=ord_obj,
                    from_status=prev_st,
                    to_status=Order.Status.COMPLETED,
                    note="Session closed and table cleaned",
                    changed_by=request.user
                )
                try:
                    from apps.billing.services import ensure_final_invoice
                    ensure_final_invoice(ord_obj.parent_order if ord_obj.parent_order_id else ord_obj)
                except Exception:
                    pass
                # pyrefly: ignore[missing-import]
                from apps.realtime.publish import publish_order_event
                try:
                    publish_order_event(ord_obj)
                except Exception:
                    pass

            # 3. Update table status to AVAILABLE persistently
            cur = table.status
            table.status = DiningTable.Status.AVAILABLE
            table.save(update_fields=["status", "updated_at"])

        self.audit("clean_table", table, {"from": cur, "to": "AVAILABLE"})
        # pyrefly: ignore[missing-import]
        from apps.realtime.publish import publish_catalog_event
        publish_catalog_event(table.branch_id, "table", "updated")
        return Response(self.get_serializer(table).data)

    @action(detail=True, methods=["post"], url_path="regenerate-qr", permission_classes=[IsAdminLevel])
    def regenerate_qr(self, request, pk=None):
        """Issue a new QR identifier. The old printed QR stops working immediately."""
        if not qr_ordering_enabled():
            return Response({"detail": "QR codes are turned off in Settings.", "code": "qr_disabled"}, status=409)
        table = self.get_object()
        table.qr_code = uuid.uuid4()
        table.qr_is_active = True
        table.save(update_fields=["qr_code", "qr_is_active", "updated_at"])
        self.audit("regenerate_qr", table)
        return Response(self.get_serializer(table).data)

    @action(detail=True, methods=["get"], url_path="qr", permission_classes=[IsStaffMember])
    def qr_image(self, request, pk=None):
        if not qr_ordering_enabled():
            return Response({"detail": "QR codes are turned off in Settings.", "code": "qr_disabled"}, status=409)
        table = self.get_object()
        if not (table.is_active and table.qr_is_active):
            return Response({"detail": "QR code is inactive."}, status=status.HTTP_409_CONFLICT)
        resp = HttpResponse(render_png(table), content_type="image/png")
        if request.query_params.get("download"):
            resp["Content-Disposition"] = f'attachment; filename="table-{table.table_number}-qr.png"'
        return resp


class QRResolveView(APIView):
    """Public: resolve a scanned QR identifier to its branch and table. Every failure looks the same."""

    permission_classes = [AllowAny]
    authentication_classes = []
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "qr_resolve"

    def get(self, request, qr):
        if not qr_ordering_enabled():
            return Response({"detail": "QR codes are turned off.", "code": "qr_disabled"}, status=409)
        invalid = Response({"detail": "Invalid or inactive QR code.", "code": "qr_invalid"}, status=404)
        table = None
        raw_qr = str(qr).strip()
        try:
            code = uuid.UUID(raw_qr)
            table = DiningTable.objects.select_related("branch").filter(qr_code=code).first()
        except (ValueError, AttributeError):
            pass

        if not table:
            if raw_qr.upper().startswith("FOODIE-TABLE-"):
                num_str = raw_qr[len("FOODIE-TABLE-"):].strip()
                if num_str.isdigit():
                    table = DiningTable.objects.select_related("branch").filter(pk=int(num_str)).first()
            elif raw_qr.isdigit():
                table = DiningTable.objects.select_related("branch").filter(pk=int(raw_qr)).first()

        if not table or not (table.is_active and table.qr_is_active and table.branch.is_active):
            return invalid

        # Sprint K.2: Occupied table & session ownership resolution
        active_orders = list(
            Order.objects.filter(table=table, status__in=Order.ACTIVE_STATUSES)
            .order_by("-id")
        )
        is_occupied = table.status == DiningTable.Status.OCCUPIED or len(active_orders) > 0
        is_session_owner = False
        occupied_by_other = False

        if is_occupied:
            # Determine requester identity (optional JWT or guest_token)
            req_user = None
            auth_header = request.META.get("HTTP_AUTHORIZATION", "")
            if auth_header.startswith("Bearer "):
                try:
                    from apps.accounts.services import PasswordVersionJWTAuthentication
                    validated = PasswordVersionJWTAuthentication().authenticate(request)
                    if validated:
                        req_user = validated[0]
                except Exception:
                    req_user = None
            guest_token = (
                request.META.get("HTTP_X_GUEST_TOKEN")
                or request.query_params.get("guest_token")
                or ""
            ).strip()

            if active_orders:
                for ao in active_orders:
                    if guest_token and len(guest_token) >= 20 and getattr(ao, "guest_token", None):
                        from apps.carts.services import hash_token
                        if str(ao.guest_token) == hash_token(guest_token):
                            is_session_owner = True
                            break
                    if req_user and getattr(req_user, "is_authenticated", False):
                        if ao.customer_id and ao.customer_id == req_user.id:
                            is_session_owner = True
                            break
                        u_phone = str(getattr(req_user, "phone", "") or "").replace("+91", "").strip()
                        o_phone = str(ao.customer_phone or "").replace("+91", "").strip()
                        if u_phone and not u_phone.upper().startswith("NOPHONE") and o_phone and u_phone == o_phone:
                            is_session_owner = True
                            break
                        if getattr(req_user, "user_type", None) != "CUSTOMER" or getattr(req_user, "is_superuser", False):
                            is_session_owner = True
                            break
                occupied_by_other = not is_session_owner
            else:
                # Table manually marked OCCUPIED by staff with no active order yet
                occupied_by_other = True

        return Response({
            "branch": {"id": table.branch_id, "name": table.branch.name},
            "table": {
                "id": table.id,
                "table_number": table.table_number,
                "location": table.location,
                "capacity": table.capacity,
                "status": table.status,
                "is_occupied": is_occupied,
                "is_session_owner": is_session_owner,
                "occupied_by_other": occupied_by_other,
            },
        })


class DiningAreaViewSet(AuditedMixin, BranchScopedMixin, viewsets.ModelViewSet):
    """Named floors or areas for a branch. Deleting a view does not delete its tables."""

    audit_entity = "TableView"
    queryset = TableView.objects.select_related("branch").order_by("name")
    serializer_class = TableViewSerializer
    permission_classes = [StaffReadAdminWrite]
    filterset_fields = ["branch"]
    search_fields = ["name"]

    def destroy(self, request, *args, **kwargs):
        view = self.get_object()
        view.tables.update(table_view=None)
        self.audit("delete", view)
        view.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class PublicBranchListView(APIView):
    """Active branches a customer can open a menu for. Id and name only."""

    permission_classes = [AllowAny]
    authentication_classes = []
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "public_menu"

    def get(self, request):
        branches = Branch.objects.filter(is_active=True).annotate(
            dish_count=Count("foods", filter=Q(foods__is_active=True))
        ).order_by("-dish_count", "name")
        rows = [{
            "id": b.id, "name": b.name, "code": b.code, "dish_count": b.dish_count,
            "is_primary": b.is_primary, "is_active": True, "status": "Active",
            "city": b.city
        } for b in branches]
        return Response(rows)


class PublicAvailableTablesView(APIView):
    """Tables a customer may start a new dine-in order at. Availability is the live table status."""

    permission_classes = [AllowAny]
    authentication_classes = []
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "public_menu"

    def get(self, request, branch_id):
        branch = Branch.objects.filter(pk=branch_id, is_active=True).first()
        if branch is None:
            return Response({"detail": "Branch not found."}, status=status.HTTP_404_NOT_FOUND)
        # Tables remain OCCUPIED after payment/completion until staff clicks "Ready To Clean" (/api/tables/<id>/clean/).
        tables = branch.tables.filter(is_active=True).order_by("table_number")
        return Response([{
            "id": t.id, "table_number": t.table_number, "location": t.location, "capacity": t.capacity,
            "status": t.status,
            "available": t.status == DiningTable.Status.AVAILABLE and t.qr_is_active,
        } for t in tables])



class PublicRestaurantSettingsView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []

    def get(self, request):
        from .models import qr_ordering_enabled, card_payment_enabled
        return Response({
            "qr_enabled": qr_ordering_enabled(),
            "card_enabled": card_payment_enabled(),
        })


class RestaurantSettingsView(APIView):
    """Staff can read the restaurant switches. Only an administrator can change them."""

    def get_permissions(self):
        if self.request.method == "GET":
            return [IsStaffMember()]
        return [IsAdminLevel()]

    def get(self, request):
        from .models import qr_ordering_enabled, card_payment_enabled
        return Response({
            "qr_enabled": qr_ordering_enabled(),
            "card_enabled": card_payment_enabled(),
        })

    def patch(self, request):
        from .models import RestaurantSetting
        row, _ = RestaurantSetting.objects.get_or_create(pk=1, defaults={"qr_enabled": True, "card_enabled": True})
        fields_to_update = []
        if "qr_enabled" in request.data:
            row.qr_enabled = bool(request.data.get("qr_enabled"))
            fields_to_update.append("qr_enabled")
        if "card_enabled" in request.data:
            row.card_enabled = bool(request.data.get("card_enabled"))
            fields_to_update.append("card_enabled")
        if fields_to_update:
            row.save(update_fields=fields_to_update)
        return Response({
            "qr_enabled": row.qr_enabled,
            "card_enabled": getattr(row, "card_enabled", True),
        })
