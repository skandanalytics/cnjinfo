import logging

logger = logging.getLogger("foodie.requests")

class BranchAuditLoggingMiddleware:
    """
    Diagnostic middleware for request & branch visibility:
    Logs [REQ] USER={user_id} BRANCH={branch_id} ENDPOINT={path} METHOD={method}
    """
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        user_id = "ANONYMOUS"
        if hasattr(request, "user") and request.user and getattr(request.user, "is_authenticated", False):
            user_id = str(request.user.id)
        
        branch_id = (
            request.GET.get("branch") or 
            request.headers.get("X-Branch-Id") or 
            (str(getattr(request.user, "branch_id", None)) if hasattr(request, "user") and request.user and getattr(request.user, "is_authenticated", False) else None)
        ) or "NONE"

        # Output diagnostic log to console / stdout
        print(f"[REQ] USER={user_id} BRANCH={branch_id} ENDPOINT={request.path} METHOD={request.method}", flush=True)

        response = self.get_response(request)
        return response
