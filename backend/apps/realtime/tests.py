from datetime import timedelta

from asgiref.sync import sync_to_async
from channels.layers import get_channel_layer
from channels.testing import WebsocketCommunicator
from django.test import TransactionTestCase
from rest_framework_simplejwt.tokens import AccessToken

from apps.accounts.models import Employee, User
from apps.accounts.services import issue_tokens, password_version_hash
from apps.branches.models import Branch
from config.asgi import application


class WebSocketPasswordVersionAuthTests(TransactionTestCase):
    def setUp(self):
        self.branch_a = Branch.objects.create(name="WS Branch A", code="WSA", address="Addr A")
        self.branch_b = Branch.objects.create(name="WS Branch B", code="WSB", address="Addr B")

        self.admin_user = User.objects.create_user(
            phone="+919876511001",
            password="InitialPass!2026",
            name="WS Admin",
            user_type=User.UserType.EMPLOYEE,
            is_staff=True,
        )
        self.admin_emp = Employee.objects.create(
            user=self.admin_user,
            branch=self.branch_a,
            role=Employee.Role.ADMIN,
            employee_code="WSA001",
            status=Employee.Status.ACTIVE,
        )

        self.customer_user = User.objects.create_user(
            phone="+919876511002",
            password="CustPass!2026",
            name="WS Customer",
            user_type=User.UserType.CUSTOMER,
        )

    async def test_valid_token_connects_and_rejects_expired_invalid_inactive_and_missing_pw_ver(self):
        # 1. Valid current token connects
        valid_tok = (await sync_to_async(issue_tokens)(self.admin_user))["access"]
        comm_ok = WebsocketCommunicator(application, f"/ws/orders/?token={valid_tok}")
        connected, _ = await comm_ok.connect()
        self.assertTrue(connected)
        await comm_ok.send_json_to({"type": "ping"})
        self.assertEqual(await comm_ok.receive_json_from(), {"type": "pong"})
        await comm_ok.disconnect()

        # 2. Invalid token rejected with 4401
        comm_bad = WebsocketCommunicator(application, "/ws/orders/?token=not-a-valid-jwt")
        ok_bad, code_bad = await comm_bad.connect()
        self.assertFalse(ok_bad)
        self.assertEqual(code_bad, 4401)

        # 3. Expired token rejected with 4401
        exp_tok = AccessToken.for_user(self.admin_user)
        exp_tok["pw_ver"] = password_version_hash(self.admin_user)
        exp_tok.set_exp(lifetime=timedelta(seconds=-10))
        comm_exp = WebsocketCommunicator(application, f"/ws/orders/?token={str(exp_tok)}")
        ok_exp, code_exp = await comm_exp.connect()
        self.assertFalse(ok_exp)
        self.assertEqual(code_exp, 4401)

        # 4. Token without pw_ver claim rejected with 4401
        no_pw_ver_tok = AccessToken.for_user(self.admin_user)
        comm_nover = WebsocketCommunicator(application, f"/ws/orders/?token={str(no_pw_ver_tok)}")
        ok_nover, code_nover = await comm_nover.connect()
        self.assertFalse(ok_nover)
        self.assertEqual(code_nover, 4401)

        # 5. Inactive user rejected with 4401
        self.admin_user.is_active = False
        await self.admin_user.asave(update_fields=["is_active"])
        comm_inact = WebsocketCommunicator(application, f"/ws/orders/?token={valid_tok}")
        ok_inact, code_inact = await comm_inact.connect()
        self.assertFalse(ok_inact)
        self.assertEqual(code_inact, 4401)

    async def test_password_change_invalidates_old_ws_token_and_allows_new_token(self):
        old_tok = (await sync_to_async(issue_tokens)(self.admin_user))["access"]
        comm_before = WebsocketCommunicator(application, f"/ws/orders/?token={old_tok}")
        connected_before, _ = await comm_before.connect()
        self.assertTrue(connected_before)
        await comm_before.disconnect()

        # Change password
        self.admin_user.set_password("UpdatedPass!2026")
        await self.admin_user.asave(update_fields=["password"])

        # Old token must be rejected
        comm_old = WebsocketCommunicator(application, f"/ws/orders/?token={old_tok}")
        ok_old, code_old = await comm_old.connect()
        self.assertFalse(ok_old)
        self.assertEqual(code_old, 4401)

        # Newly issued token must connect
        new_tok = (await sync_to_async(issue_tokens)(self.admin_user))["access"]
        comm_new = WebsocketCommunicator(application, f"/ws/orders/?token={new_tok}")
        ok_new, _ = await comm_new.connect()
        self.assertTrue(ok_new)
        await comm_new.disconnect()

    async def test_branch_and_customer_group_isolation_preserved(self):
        staff_tok = (await sync_to_async(issue_tokens)(self.admin_user))["access"]
        cust_tok = (await sync_to_async(issue_tokens)(self.customer_user))["access"]

        comm_staff = WebsocketCommunicator(application, f"/ws/orders/?token={staff_tok}")
        comm_cust = WebsocketCommunicator(application, f"/ws/orders/?token={cust_tok}")
        self.assertTrue((await comm_staff.connect())[0])
        self.assertTrue((await comm_cust.connect())[0])

        layer = get_channel_layer()
        # Broadcast to branch B -> neither branch A staff nor customer should receive it
        await layer.group_send(
            f"branch-{self.branch_b.id}",
            {"type": "order_event", "event": "order_created", "order_id": 101},
        )
        # Broadcast to branch A -> branch A staff receives it, customer does not
        await layer.group_send(
            f"branch-{self.branch_a.id}",
            {"type": "order_event", "event": "order_created", "order_id": 102},
        )
        staff_msg = await comm_staff.receive_json_from()
        self.assertEqual(staff_msg["order_id"], 102)

        # Broadcast to customer group -> customer receives it
        await layer.group_send(
            f"customer-{self.customer_user.id}",
            {"type": "order_event", "event": "order_updated", "order_id": 202},
        )
        cust_msg = await comm_cust.receive_json_from()
        self.assertEqual(cust_msg["order_id"], 202)

        await comm_staff.disconnect()
        await comm_cust.disconnect()
