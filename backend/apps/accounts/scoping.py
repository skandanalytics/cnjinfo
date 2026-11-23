"""Branch isolation helpers. Every staff-facing queryset must pass through scope_queryset()."""
from .permissions import get_active_employee


def allowed_branch_id(user):
    """None means 'all branches' (owner-level staff with no branch). Raises LookupError for non-staff."""
    if getattr(user, "is_superuser", False):
        return None
    emp = get_active_employee(user)
    if emp is None:
        raise LookupError("Not an active staff member")
    if emp.role == "SUPER_ADMIN":
        return None
    return emp.branch_id


def scope_queryset(qs, user, branch_field="branch", request_branch=None):
    try:
        branch_id = allowed_branch_id(user)
    except LookupError:
        return qs.none()
    
    # If user is restricted to a branch (e.g. non-superadmin), enforce their branch
    if branch_id is not None:
        if request_branch is not None and str(request_branch).upper() != "ALL":
            try:
                rb_int = int(request_branch)
                if rb_int != branch_id:
                    # User requested a branch they are NOT authorized for -> deny/empty
                    return qs.none()
            except (ValueError, TypeError):
                return qs.none()
        return qs.filter(**{f"{branch_field}_id": branch_id})

    # If user has global access (SUPER_ADMIN / owner):
    # If they passed an explicit branch query/header, filter to it!
    if request_branch is not None and str(request_branch).upper() != "ALL":
        try:
            rb_int = int(request_branch)
            return qs.filter(**{f"{branch_field}_id": rb_int})
        except (ValueError, TypeError):
            pass

    return qs


def can_access_branch(user, branch_id):
    try:
        allowed = allowed_branch_id(user)
    except LookupError:
        return False
    if allowed is None:
        return True
    try:
        return int(allowed) == int(branch_id)
    except (ValueError, TypeError):
        return str(allowed) == str(branch_id)


class BranchScopedMixin:
    """For DRF views: restricts get_queryset() to the staff member's branch or explicit branch param."""

    branch_field = "branch"

    def get_queryset(self):
        req_branch = (
            self.request.query_params.get("branch") or
            self.request.headers.get("X-Branch-Id") or
            self.request.META.get("HTTP_X_BRANCH_ID")
        )
        return scope_queryset(super().get_queryset(), self.request.user, self.branch_field, request_branch=req_branch)
