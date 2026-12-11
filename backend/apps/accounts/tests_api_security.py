from rest_framework.test import APITestCase

from apps.accounts.models import Employee, User
from apps.accounts.services import issue_tokens
from apps.branches.models import Branch


class ApiSecurityHardeningTests(APITestCase):
    def setUp(self):
        self.branch = Branch.objects.create(name="Sec Branch", code="SECB", address="1 Sec St")
        self.admin = User.objects.create_user(phone="9000000099", name="Sec Admin", user_type=User.UserType.EMPLOYEE)
        Employee.objects.create(user=self.admin, branch=self.branch, employee_code="SECADM", role=Employee.Role.ADMIN)

    def test_browser_accept_html_never_renders_drf_browsable_api(self):
        for path, expected_status in (
            ("/api/cart/?branch=29", 400),
            ("/api/orders/", 401),
            ("/api/employees/", 401),
            ("/api/coupons/", 401),
        ):
            res = self.client.get(path, HTTP_ACCEPT="text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
            self.assertEqual(res.status_code, expected_status, path)
            self.assertEqual(res["Content-Type"].split(";")[0], "application/json", path)
            body = res.content.decode("utf-8", errors="ignore")
            self.assertNotIn("Django REST Framework", body)
            self.assertNotIn("<html", body.lower())

    def test_api_root_discovery_disabled(self):
        res = self.client.get("/api/", HTTP_ACCEPT="text/html,application/json")
        self.assertEqual(res.status_code, 404)

    def test_options_metadata_disabled_for_anonymous_and_authenticated(self):
        res_anon = self.client.options("/api/orders/")
        self.assertEqual(res_anon.status_code, 401)
        self.assertNotIn("actions", res_anon.content.decode("utf-8", errors="ignore"))

        c = self.client_class()
        c.credentials(HTTP_AUTHORIZATION=f"Bearer {issue_tokens(self.admin)['access']}")
        res_auth = c.options("/api/orders/")
        self.assertEqual(res_auth.status_code, 405)
        self.assertNotIn("actions", res_auth.content.decode("utf-8", errors="ignore"))
