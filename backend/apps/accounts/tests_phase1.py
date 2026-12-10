import io
import json
import logging
from unittest.mock import patch

from django.core import mail
from django.db import transaction
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from apps.accounts.apps import ensure_default_admin
from apps.accounts.models import Employee, OTPRequest, User
from apps.accounts.phone import normalize_phone
from apps.accounts.serializers import VerifyOTPSerializer
from apps.accounts.services import issue_tokens
from apps.accounts.sms import GreenApiGroupProvider, SmsDeliveryError
from apps.branches.models import Branch, DiningTable
from apps.orders.models import Order


class Phase1SecurityAndAuthTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.branch = Branch.objects.create(
            name="Main Branch",
            address="123 MG Road",
            city="Bengaluru",
            contact_number="+919876543210",
            opening_hours="09:00 AM - 11:00 PM",
            is_primary=True,
            is_active=True,
        )
        self.super_user = User.objects.create_user(
            phone="+919876500001",
            password="StrongPass!2026",
            name="Root Owner",
            email="owner@foodie.test",
            user_type=User.UserType.EMPLOYEE,
            is_staff=True,
            is_superuser=True,
        )
        self.super_emp = Employee.objects.create(
            user=self.super_user,
            employee_code="EMP0001",
            role=Employee.Role.SUPER_ADMIN,
            department="Management",
            status=Employee.Status.ACTIVE,
        )

    def _auth_super(self):
        tokens = issue_tokens(self.super_user)
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {tokens['access']}")
        return tokens

    # --- Task 1: Account Creation Email Notifications ---
    @override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend")
    def test_account_creation_emails_sent_on_commit_without_secrets(self):
        self._auth_super()
        with self.captureOnCommitCallbacks(execute=True):
            res_emp = self.client.post(
                "/api/employees/",
                {
                    "name": "Alice Staff",
                    "phone": "9876500002",
                    "email": "alice@foodie.test",
                    "password": "TempSecret!999",
                    "branch": self.branch.id,
                    "role": Employee.Role.CHEF,
                    "department": "Kitchen",
                    "job_title": "Chef",
                },
                format="json",
            )
        self.assertEqual(res_emp.status_code, 201, res_emp.data)
        self.assertEqual(len(mail.outbox), 1)
        self.assertIn("alice@foodie.test", mail.outbox[0].to)
        self.assertIn("Assigned Role: Chef", mail.outbox[0].body)
        self.assertIn("Main Branch", mail.outbox[0].body)
        self.assertNotIn("TempSecret!999", mail.outbox[0].body)

        mail.outbox.clear()
        with self.captureOnCommitCallbacks(execute=True):
            res_admin = self.client.post(
                "/api/employees/",
                {
                    "name": "Branch Admin",
                    "phone": "9876500099",
                    "email": "badmin@foodie.test",
                    "password": "AdminSecret!888",
                    "branch": self.branch.id,
                    "role": Employee.Role.ADMIN,
                    "department": "Management",
                    "job_title": "Manager",
                },
                format="json",
            )
        self.assertEqual(res_admin.status_code, 201, res_admin.data)
        self.assertEqual(len(mail.outbox), 1)
        self.assertIn("badmin@foodie.test", mail.outbox[0].to)
        self.assertIn("Assigned Role: Admin", mail.outbox[0].body)
        self.assertIn("Main Branch", mail.outbox[0].body)
        self.assertNotIn("AdminSecret!888", mail.outbox[0].body)

        mail.outbox.clear()
        with self.captureOnCommitCallbacks(execute=True):
            res_branch = self.client.post(
                "/api/branches/",
                {
                    "name": "Indiranagar Branch",
                    "address": "45 100ft Rd",
                    "city": "Bengaluru",
                    "contact_number": "9876500003",
                    "email": "indira@foodie.test",
                    "manager_name": "Bob Manager",
                    "opening_hours": "10:00 AM - 11:00 PM",
                    "cover_image_url": "https://example.com/branch.jpg",
                },
                format="json",
            )
        self.assertEqual(res_branch.status_code, 201, res_branch.data)
        self.assertEqual(len(mail.outbox), 2)  # branch email + creator email
        all_bodies = "\n".join(m.body for m in mail.outbox)
        self.assertIn("Indiranagar Branch", all_bodies)

    @override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend")
    def test_failed_email_does_not_rollback_employee_creation(self):
        self._auth_super()
        with patch("apps.accounts.services.send_mail", side_effect=RuntimeError("SMTP down")):
            with self.captureOnCommitCallbacks(execute=True):
                res = self.client.post(
                    "/api/employees/",
                    {
                        "name": "Charlie Staff",
                        "phone": "9876500004",
                        "email": "charlie@foodie.test",
                        "password": "Zx9!mPq#4821",
                        "branch": self.branch.id,
                        "role": Employee.Role.CHEF,
                        "department": "Kitchen",
                        "job_title": "Chef",
                    },
                    format="json",
                )
        self.assertEqual(res.status_code, 201)
        self.assertTrue(User.objects.filter(email="charlie@foodie.test").exists())

    # --- Task 2: Independent Super Admin Creation ---
    def test_super_admin_creation_creates_independent_accounts(self):
        self._auth_super()
        res_a = self.client.post(
            "/api/employees/",
            {
                "name": "Super A",
                "phone": "9876500010",
                "email": "supera@foodie.test",
                "password": "SuperAPass!2026",
                "role": Employee.Role.SUPER_ADMIN,
                "department": "Management",
                "job_title": "Owner",
            },
            format="json",
        )
        self.assertEqual(res_a.status_code, 201, res_a.data)

        res_b = self.client.post(
            "/api/employees/",
            {
                "name": "Super B",
                "phone": "9876500011",
                "email": "superb@foodie.test",
                "password": "SuperBPass!2026",
                "role": Employee.Role.SUPER_ADMIN,
                "department": "Management",
                "job_title": "Owner",
            },
            format="json",
        )
        self.assertEqual(res_b.status_code, 201, res_b.data)

        emp_a = Employee.objects.get(id=res_a.data["id"])
        emp_b = Employee.objects.get(id=res_b.data["id"])
        self.assertNotEqual(emp_a.user_id, emp_b.user_id)
        self.assertNotEqual(emp_a.employee_code, emp_b.employee_code)
        self.assertTrue(emp_a.user.is_staff and emp_a.user.is_superuser)
        self.assertTrue(emp_b.user.is_staff and emp_b.user.is_superuser)

        # Missing email rejected for Super Admin
        res_no_email = self.client.post(
            "/api/employees/",
            {
                "name": "Super NoEmail",
                "phone": "9876500012",
                "password": "SuperCPass!2026",
                "role": Employee.Role.SUPER_ADMIN,
                "department": "Management",
                "job_title": "Owner",
            },
            format="json",
        )
        self.assertEqual(res_no_email.status_code, 400)

    # --- Task 3 & 7: Password Reset Security & No Hardcoded Bypass ---
    @override_settings(DEBUG=True, OTP_PROVIDER="console")
    def test_password_reset_revokes_tokens_and_rejects_old_or_dev_passwords(self):
        # Issue token before reset
        old_tokens = issue_tokens(self.super_user)
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {old_tokens['access']}")
        me_before = self.client.get("/api/auth/me/")
        self.assertEqual(me_before.status_code, 200)

        # Dev hardcoded passwords must NOT work even in DEBUG=True
        self.client.credentials()
        for bad_pw in ("Admin@123", "admin123", "123456"):
            bad_login = self.client.post(
                "/api/auth/staff/login/",
                {"employee_code": self.super_emp.employee_code, "password": bad_pw},
                format="json",
            )
            self.assertEqual(bad_login.status_code, 401)

        # Send reset OTP (capture OTP sent to ConsoleProvider)
        captured = {}
        with patch(
            "apps.accounts.sms.ConsoleProvider.send_otp",
            side_effect=lambda phone, code: captured.setdefault("code", code),
        ):
            send_res = self.client.post(
                "/api/auth/staff/forgot-password/send-otp/",
                {"identifier": self.super_emp.employee_code},
                format="json",
            )
        self.assertEqual(send_res.status_code, 200, send_res.data)
        otp_code = captured["code"]

        # Reset password
        reset_res = self.client.post(
            "/api/auth/staff/forgot-password/reset/",
            {
                "identifier": self.super_emp.employee_code,
                "otp": otp_code,
                "new_password": "NewStrongPass!2026",
                "confirm_password": "NewStrongPass!2026",
            },
            format="json",
        )
        self.assertEqual(reset_res.status_code, 200, reset_res.data)

        # Old password must fail
        old_login = self.client.post(
            "/api/auth/staff/login/",
            {"employee_code": self.super_emp.employee_code, "password": "StrongPass!2026"},
            format="json",
        )
        self.assertEqual(old_login.status_code, 401)

        # Old access token must fail immediately (pw_ver mismatch)
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {old_tokens['access']}")
        me_after = self.client.get("/api/auth/me/")
        self.assertEqual(me_after.status_code, 401)

        # Old refresh token must fail (blacklisted)
        self.client.credentials()
        ref_after = self.client.post("/api/auth/refresh/", {"refresh": old_tokens["refresh"]}, format="json")
        self.assertEqual(ref_after.status_code, 401)

        # New password must succeed
        new_login = self.client.post(
            "/api/auth/staff/login/",
            {"employee_code": self.super_emp.employee_code, "password": "NewStrongPass!2026"},
            format="json",
        )
        self.assertEqual(new_login.status_code, 200)

    # --- Task 4: Phone Number Validation ---
    def test_phone_validation_rejects_invalid_formats(self):
        for invalid in ("98765abcde", "98765 43210", "98765-43210", "(987)6543210", "-9876543210", "1e10", "9876543210!"):
            with self.assertRaises(ValueError):
                normalize_phone(invalid)
        self.assertEqual(normalize_phone("9876543210"), "+919876543210")
        self.assertEqual(normalize_phone("+919876543210"), "+919876543210")

    # --- Task 5: OTP Field Validation ---
    def test_otp_validation_numeric_only_and_preserves_leading_zero(self):
        for bad in ("12a456", "123 456", "12345", "123456!", "abcdef"):
            s = VerifyOTPSerializer(data={"phone": "9876543210", "otp": bad})
            self.assertFalse(s.is_valid(), f"Expected {bad} to be rejected")
        good = VerifyOTPSerializer(data={"phone": "9876543210", "otp": "012345"})
        self.assertTrue(good.is_valid(), good.errors)
        self.assertEqual(good.validated_data["otp"], "012345")

    # --- Task 6: Green API WhatsApp OTP Validation ---
    @override_settings(
        OTP_PROVIDER="green_api",
        GREEN_API_INSTANCE_ID="",
        GREEN_API_TOKEN="",
        GREEN_API_GROUP_ID="",
    )
    def test_green_api_missing_credentials_raises_and_deletes_otp_request(self):
        res = self.client.post("/api/auth/otp/send/", {"phone": "9876500020"}, format="json")
        self.assertEqual(res.status_code, 503)
        self.assertFalse(OTPRequest.objects.filter(phone="+919876500020").exists())

    @override_settings(
        OTP_PROVIDER="green_api",
        GREEN_API_INSTANCE_ID="inst123",
        GREEN_API_TOKEN="tok123",
        GREEN_API_GROUP_ID="120363000000000000@g.us",
    )
    def test_green_api_success_mock_and_no_plaintext_otp_in_logs(self):
        fake_resp = io.BytesIO(json.dumps({"idMessage": "BAE59999"}).encode("utf-8"))
        fake_resp.status = 200
        with patch("urllib.request.urlopen") as mock_open:
            mock_open.return_value.__enter__.return_value = fake_resp
            with self.assertLogs("apps.accounts.sms", level=logging.INFO) as cm:
                GreenApiGroupProvider().send_otp("+919876500021", "654321")
        joined_logs = "\n".join(cm.output)
        self.assertNotIn("654321", joined_logs)

    @override_settings(
        OTP_PROVIDER="green_api",
        GREEN_API_INSTANCE_ID="inst123",
        GREEN_API_TOKEN="tok123",
        GREEN_API_GROUP_ID="120363000000000000@g.us",
    )
    def test_green_api_missing_idmessage_raises_delivery_error(self):
        fake_resp = io.BytesIO(json.dumps({"error": "invalid group"}).encode("utf-8"))
        fake_resp.status = 200
        with patch("urllib.request.urlopen") as mock_open:
            mock_open.return_value.__enter__.return_value = fake_resp
            with self.assertRaises(SmsDeliveryError):
                GreenApiGroupProvider().send_otp("+919876500022", "654321")

    # --- Task 7: No Hardcoded Super Admin Auto-Provisioning ---
    @override_settings(DEBUG=True)
    def test_no_hardcoded_super_admin_auto_provisioning(self):
        Employee.objects.all().delete()
        User.objects.all().delete()
        with patch.dict("os.environ", {"INITIAL_SUPERADMIN_PHONE": "", "INITIAL_SUPERADMIN_PASSWORD": ""}, clear=False):
            ensure_default_admin(sender=None)
        self.assertFalse(User.objects.filter(phone="9192436828").exists())
        res = self.client.post(
            "/api/auth/staff/login/",
            {"employee_code": "ADMIN", "password": "Admin@123"},
            format="json",
        )
        self.assertEqual(res.status_code, 401)
        self.assertFalse(User.objects.filter(phone="9192436828").exists())

    # --- Phase 1 Final Security Patch: QRResolveView PasswordVersionJWTAuthentication ---
    def test_qr_resolve_optional_jwt_respects_password_version_and_anonymous_flow(self):
        from datetime import timedelta
        from rest_framework_simplejwt.tokens import AccessToken

        table = DiningTable.objects.create(
            branch=self.branch,
            table_number="T1",
            capacity=4,
            status=DiningTable.Status.OCCUPIED,
            is_active=True,
            qr_is_active=True,
        )
        customer_a = User.objects.create_user(
            phone="+919876500050",
            password="CustAPass!2026",
            name="Customer A",
            user_type=User.UserType.CUSTOMER,
        )
        customer_b = User.objects.create_user(
            phone="+919876500051",
            password="CustBPass!2026",
            name="Customer B",
            user_type=User.UserType.CUSTOMER,
        )
        Order.objects.create(
            order_number="ORD-QR-TEST-1",
            branch=self.branch,
            table=table,
            order_type="DINE_IN",
            status=Order.ACTIVE_STATUSES[0],
            customer=customer_a,
            customer_phone=customer_a.phone,
        )
        qr_url = f"/api/public/qr/{table.qr_code}/"

        # Test 1: Anonymous QR access (no Authorization header)
        self.client.credentials()
        anon_res = self.client.get(qr_url)
        self.assertEqual(anon_res.status_code, 200)
        self.assertTrue(anon_res.data["table"]["is_occupied"])
        self.assertFalse(anon_res.data["table"]["is_session_owner"])
        self.assertTrue(anon_res.data["table"]["occupied_by_other"])

        # Test 2: Valid authenticated session owner
        tokens_a_old = issue_tokens(customer_a)
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {tokens_a_old['access']}")
        owner_res = self.client.get(qr_url)
        self.assertEqual(owner_res.status_code, 200)
        self.assertTrue(owner_res.data["table"]["is_session_owner"])
        self.assertFalse(owner_res.data["table"]["occupied_by_other"])

        # Test 3: Expired JWT falls back to anonymous/non-owner
        expired_tok = AccessToken.for_user(customer_a)
        expired_tok["pw_ver"] = AccessToken(tokens_a_old["access"])["pw_ver"]
        expired_tok.set_exp(lifetime=timedelta(seconds=-10))
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {str(expired_tok)}")
        exp_res = self.client.get(qr_url)
        self.assertEqual(exp_res.status_code, 200)
        self.assertFalse(exp_res.data["table"]["is_session_owner"])
        self.assertTrue(exp_res.data["table"]["occupied_by_other"])

        # Test 4: Password reset followed by old access token -> old token rejected for session ownership
        customer_a.set_password("CustANewPass!2026")
        customer_a.save(update_fields=["password"])
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {tokens_a_old['access']}")
        old_tok_res = self.client.get(qr_url)
        self.assertEqual(old_tok_res.status_code, 200)
        self.assertFalse(old_tok_res.data["table"]["is_session_owner"])
        self.assertTrue(old_tok_res.data["table"]["occupied_by_other"])

        # Test 5: New access token accepted for session ownership
        tokens_a_new = issue_tokens(customer_a)
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {tokens_a_new['access']}")
        new_tok_res = self.client.get(qr_url)
        self.assertEqual(new_tok_res.status_code, 200)
        self.assertTrue(new_tok_res.data["table"]["is_session_owner"])
        self.assertFalse(new_tok_res.data["table"]["occupied_by_other"])

        # Test 6: Unrelated customer does NOT get session ownership
        tokens_b = issue_tokens(customer_b)
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {tokens_b['access']}")
        other_res = self.client.get(qr_url)
        self.assertEqual(other_res.status_code, 200)
        self.assertFalse(other_res.data["table"]["is_session_owner"])
        self.assertTrue(other_res.data["table"]["occupied_by_other"])

    # --- Phase 10 Stage 3A (HIGH-1): OTPError.error_code handling in Staff Forgot Password ---
    @override_settings(DEBUG=True, OTP_PROVIDER="console", OTP_RESEND_COOLDOWN_SECONDS=60)
    def test_staff_forgot_password_otp_errors_return_structured_responses(self):
        from datetime import timedelta
        from django.utils import timezone

        self.client.credentials()
        captured = {}
        with patch(
            "apps.accounts.sms.ConsoleProvider.send_otp",
            side_effect=lambda phone, code: captured.setdefault("code", code),
        ):
            first_send = self.client.post(
                "/api/auth/staff/forgot-password/send-otp/",
                {"identifier": self.super_emp.employee_code},
                format="json",
            )
        self.assertEqual(first_send.status_code, 200, first_send.data)

        # 1. OTP cooldown
        cooldown_res = self.client.post(
            "/api/auth/staff/forgot-password/send-otp/",
            {"identifier": self.super_emp.employee_code},
            format="json",
        )
        self.assertEqual(cooldown_res.status_code, 429, cooldown_res.data)
        self.assertEqual(cooldown_res.data.get("code"), "otp_cooldown")
        self.assertIn("retry_after", cooldown_res.data)

        # 2. Invalid OTP
        wrong_otp = "000000" if captured["code"] != "000000" else "999999"
        invalid_res = self.client.post(
            "/api/auth/staff/forgot-password/reset/",
            {
                "identifier": self.super_emp.employee_code,
                "otp": wrong_otp,
                "new_password": "NewStrongPass!2026",
                "confirm_password": "NewStrongPass!2026",
            },
            format="json",
        )
        self.assertEqual(invalid_res.status_code, 400, invalid_res.data)
        self.assertEqual(invalid_res.data.get("code"), "otp_invalid")

        # 3. Expired OTP
        OTPRequest.objects.filter(phone=self.super_user.phone).update(
            expires_at=timezone.now() - timedelta(seconds=10)
        )
        expired_res = self.client.post(
            "/api/auth/staff/forgot-password/reset/",
            {
                "identifier": self.super_emp.employee_code,
                "otp": captured["code"],
                "new_password": "NewStrongPass!2026",
                "confirm_password": "NewStrongPass!2026",
            },
            format="json",
        )
        self.assertEqual(expired_res.status_code, 400, expired_res.data)
        self.assertEqual(expired_res.data.get("code"), "otp_expired")

    # --- Phase 10 Stage 5B (Finding 1): Short digits in employee_code must not match other user phone ---
    def test_staff_login_short_digits_do_not_match_other_user_phone_and_inactive_rejected(self):
        # Active user whose phone ends in "001"
        other_user = User.objects.create_user(
            phone="+919200000001",
            password="SharedPassword!2026",
            name="Other User",
            user_type=User.UserType.EMPLOYEE,
            is_staff=True,
        )
        Employee.objects.create(
            user=other_user,
            branch=self.branch,
            role=Employee.Role.CHEF,
            employee_code="OTHER99",
            status=Employee.Status.ACTIVE,
        )

        self.client.credentials()
        # Non-existent / deleted employee code "CHA001" must NOT match "+919200000001" via "001" suffix
        bad_res = self.client.post(
            "/api/auth/staff/login/",
            {"employee_code": "CHA001", "password": "SharedPassword!2026"},
            format="json",
        )
        self.assertEqual(bad_res.status_code, 401)

        # Legitimate employee-code and full 10-digit phone logins still succeed
        code_ok = self.client.post(
            "/api/auth/staff/login/",
            {"employee_code": "OTHER99", "password": "SharedPassword!2026"},
            format="json",
        )
        self.assertEqual(code_ok.status_code, 200)

        phone_ok = self.client.post(
            "/api/auth/staff/login/",
            {"employee_code": "9200000001", "password": "SharedPassword!2026"},
            format="json",
        )
        self.assertEqual(phone_ok.status_code, 200)

        # Inactive user is rejected
        other_user.is_active = False
        other_user.save(update_fields=["is_active"])
        inactive_res = self.client.post(
            "/api/auth/staff/login/",
            {"employee_code": "OTHER99", "password": "SharedPassword!2026"},
            format="json",
        )
        self.assertEqual(inactive_res.status_code, 403)

    # --- Phase 10 Stage 5E (Finding 3): Staff accounts cannot use customer OTP endpoints ---
    @override_settings(DEBUG=True, OTP_PROVIDER="console", OTP_RESEND_COOLDOWN_SECONDS=0)
    def test_customer_otp_rejects_staff_and_preserves_customer_and_staff_forgot_password(self):
        self.client.credentials()

        # Active, inactive, suspended, and user_type='CUSTOMER' employees must all get 403
        staff_cases = [
            ("+919876522001", "EMP_ACT", Employee.Status.ACTIVE, User.UserType.EMPLOYEE),
            ("+919876522002", "EMP_INACT", Employee.Status.INACTIVE, User.UserType.EMPLOYEE),
            ("+919876522003", "EMP_SUSP", Employee.Status.SUSPENDED, User.UserType.EMPLOYEE),
            ("+919876522004", "EMP_CUST", Employee.Status.ACTIVE, User.UserType.CUSTOMER),
        ]
        for phone, code, emp_status, u_type in staff_cases:
            u = User.objects.create_user(
                phone=phone,
                password="StaffPass!2026",
                name=f"Staff {code}",
                user_type=u_type,
                is_staff=True,
            )
            Employee.objects.create(
                user=u,
                branch=self.branch,
                role=Employee.Role.CHEF,
                employee_code=code,
                status=emp_status,
            )
            send_res = self.client.post("/api/auth/otp/send/", {"phone": phone}, format="json")
            self.assertEqual(send_res.status_code, 403, f"{code} send: {send_res.data}")
            verify_res = self.client.post(
                "/api/auth/otp/verify/", {"phone": phone, "otp": "123456"}, format="json"
            )
            self.assertEqual(verify_res.status_code, 403, f"{code} verify: {verify_res.data}")

        # Normal customer OTP send and verify still work
        cust_phone = "+919876522099"
        captured = {}
        with patch(
            "apps.accounts.sms.ConsoleProvider.send_otp",
            side_effect=lambda phone, code: captured.setdefault("cust_otp", code),
        ):
            cust_send = self.client.post("/api/auth/otp/send/", {"phone": cust_phone}, format="json")
        self.assertEqual(cust_send.status_code, 200, cust_send.data)
        cust_verify = self.client.post(
            "/api/auth/otp/verify/", {"phone": cust_phone, "otp": captured["cust_otp"]}, format="json"
        )
        self.assertEqual(cust_verify.status_code, 200, cust_verify.data)
        self.assertIn("access", cust_verify.data)

        # Staff forgot-password OTP remains functional
        staff_captured = {}
        with patch(
            "apps.accounts.sms.ConsoleProvider.send_otp",
            side_effect=lambda phone, code: staff_captured.setdefault("staff_otp", code),
        ):
            fp_send = self.client.post(
                "/api/auth/staff/forgot-password/send-otp/",
                {"identifier": "EMP_ACT"},
                format="json",
            )
        self.assertEqual(fp_send.status_code, 200, fp_send.data)
        fp_reset = self.client.post(
            "/api/auth/staff/forgot-password/reset/",
            {
                "identifier": "EMP_ACT",
                "otp": staff_captured["staff_otp"],
                "new_password": "NewStaffPass!2026",
                "confirm_password": "NewStaffPass!2026",
            },
            format="json",
        )
        self.assertEqual(fp_reset.status_code, 200, fp_reset.data)

    def test_emailjs_account_creation_emails_and_graceful_failure(self):
        import os
        from unittest.mock import MagicMock
        from apps.accounts.services import send_account_created_email

        mock_resp = MagicMock()
        mock_resp.status_code = 200
        with patch.dict(
            os.environ,
            {
                "EMAILJS_SERVICE_ID": "service_ibtycur",
                "EMAILJS_TEMPLATE_ID": "tpl_test_123",
                "EMAILJS_PUBLIC_KEY": "pub_test_123",
            },
            clear=False,
        ), patch("requests.post", return_value=mock_resp) as mock_post:
            ok = send_account_created_email(
                recipient_email="admin@branch.test",
                account_type="Branch Admin",
                recipient_name="Branch Admin User",
                identifier="BRADMIN1",
                branch_name="Indiranagar",
                assigned_role="Admin",
            )
            self.assertTrue(ok)
            self.assertEqual(mock_post.call_count, 1)
            sent_json = mock_post.call_args.kwargs["json"]
            self.assertEqual(sent_json["service_id"], "service_ibtycur")
            self.assertEqual(sent_json["template_id"], "tpl_test_123")
            self.assertEqual(sent_json["template_params"]["to_email"], "admin@branch.test")
            self.assertEqual(sent_json["template_params"]["branch_name"], "Indiranagar")
            self.assertIn("login_url", sent_json["template_params"])

        # Graceful failure when EmailJS fails and SMTP is unavailable
        with patch.dict(
            os.environ,
            {
                "EMAILJS_SERVICE_ID": "service_ibtycur",
                "EMAILJS_TEMPLATE_ID": "tpl_test_123",
                "EMAILJS_PUBLIC_KEY": "pub_test_123",
            },
            clear=False,
        ), patch("requests.post", side_effect=RuntimeError("Network down")), patch(
            "apps.accounts.services.send_mail", side_effect=RuntimeError("SMTP down")
        ):
            ok_fail = send_account_created_email(
                recipient_email="emp@branch.test",
                account_type="Employee",
                recipient_name="Emp User",
                identifier="EMP099",
            )
            self.assertFalse(ok_fail)
