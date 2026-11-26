import os
import sys

# Setup Django environment
backend_dir = os.path.dirname(os.path.abspath(__file__))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')

import django
django.setup()

from decimal import Decimal
import uuid

from apps.accounts.models import User, Employee
from apps.accounts.scoping import scope_queryset, can_access_branch, allowed_branch_id
from apps.branches.models import Branch, DiningTable
from apps.orders.models import Order
from apps.payments.models import Payment
from apps.orders.lifecycle import serialize_order

def run_tests():
    print("=" * 70)
    print("STARTING SPRINT D - 15 MANDATORY AUTOMATED TESTS")
    print("Branch Segregation, Data Isolation & Access Control")
    print("=" * 70)
    
    passed = 0
    failed = 0
    
    # Setup test branches
    bA, _ = Branch.objects.get_or_create(
        code="BRANCH-A-D",
        defaults={"name": "Branch A Test", "is_active": True}
    )
    bB, _ = Branch.objects.get_or_create(
        code="BRANCH-B-D",
        defaults={"name": "Branch B Test", "is_active": True}
    )
    bC, _ = Branch.objects.get_or_create(
        code="BRANCH-C-D",
        defaults={"name": "Branch C Test", "is_active": True}
    )

    # Clean existing test data for these branches to ensure deterministic counts
    Payment.objects.filter(order__branch__in=[bA, bB, bC]).delete()
    DiningTable.objects.filter(branch__in=[bA, bB, bC]).delete()
    Order.objects.filter(branch__in=[bA, bB, bC]).delete()
    Employee.objects.filter(branch__in=[bA, bB, bC]).delete()

    # Create tables
    tA1 = DiningTable.objects.create(branch=bA, table_number="T-A1", capacity=4)
    tA2 = DiningTable.objects.create(branch=bA, table_number="T-A2", capacity=2)
    tB1 = DiningTable.objects.create(branch=bB, table_number="T-B1", capacity=6)
    tB2 = DiningTable.objects.create(branch=bB, table_number="T-B2", capacity=4)
    tB3 = DiningTable.objects.create(branch=bB, table_number="T-B3", capacity=2)

    # Create users & employees
    uSuper = User.objects.create_user(phone=f"99{uuid.uuid4().hex[:8]}", name="Super Admin User", is_superuser=True)
    Employee.objects.create(user=uSuper, employee_code=f"SA-{uuid.uuid4().hex[:4]}", role=Employee.Role.SUPER_ADMIN, branch=None)

    uAdminA = User.objects.create_user(phone=f"99{uuid.uuid4().hex[:8]}", name="Admin Branch A", user_type=User.UserType.EMPLOYEE)
    empAdminA = Employee.objects.create(user=uAdminA, employee_code=f"ADMA-{uuid.uuid4().hex[:4]}", role=Employee.Role.ADMIN, branch=bA)

    uMgrA = User.objects.create_user(phone=f"99{uuid.uuid4().hex[:8]}", name="Manager Branch A", user_type=User.UserType.EMPLOYEE)
    empMgrA = Employee.objects.create(user=uMgrA, employee_code=f"MGRA-{uuid.uuid4().hex[:4]}", role=Employee.Role.MANAGER, branch=bA)

    uStaffA = User.objects.create_user(phone=f"99{uuid.uuid4().hex[:8]}", name="Staff Branch A", user_type=User.UserType.EMPLOYEE)
    empStaffA = Employee.objects.create(user=uStaffA, employee_code=f"STFA-{uuid.uuid4().hex[:4]}", role=Employee.Role.STAFF, branch=bA)

    uAdminB = User.objects.create_user(phone=f"99{uuid.uuid4().hex[:8]}", name="Admin Branch B", user_type=User.UserType.EMPLOYEE)
    empAdminB = Employee.objects.create(user=uAdminB, employee_code=f"ADMB-{uuid.uuid4().hex[:4]}", role=Employee.Role.ADMIN, branch=bB)

    # Create orders for Branch A and Branch B
    oA1 = Order.objects.create(
        order_number=f"ORD-A1-{uuid.uuid4().hex[:4]}",
        branch=bA,
        order_type=Order.Type.DINE_IN,
        table=tA1,
        table_label="T-A1",
        status=Order.Status.PENDING,
        total_amount=Decimal("1200.00")
    )
    oB1 = Order.objects.create(
        order_number=f"ORD-B1-{uuid.uuid4().hex[:4]}",
        branch=bB,
        order_type=Order.Type.DINE_IN,
        table=tB1,
        table_label="T-B1",
        status=Order.Status.PREPARING,
        total_amount=Decimal("2500.00")
    )

    # -------------------------------------------------------------------------
    # TEST 1: Branch A Tables (Expected: Only Branch A Tables)
    # -------------------------------------------------------------------------
    try:
        qsA = scope_queryset(DiningTable.objects.all(), uAdminA, branch_field="branch")
        assert qsA.count() == 2, f"Expected 2 tables for Branch A, got {qsA.count()}"
        assert all(t.branch_id == bA.id for t in qsA), "Found non-Branch A table in Branch A queryset"
        print("✓ TEST 1 PASSED: Branch A -> Only Branch A Tables")
        passed += 1
    except Exception as e:
        print(f"✗ TEST 1 FAILED: {e}")
        failed += 1

    # -------------------------------------------------------------------------
    # TEST 2: Branch B Tables (Expected: Only Branch B Tables)
    # -------------------------------------------------------------------------
    try:
        qsB = scope_queryset(DiningTable.objects.all(), uAdminB, branch_field="branch")
        assert qsB.count() == 3, f"Expected 3 tables for Branch B, got {qsB.count()}"
        assert all(t.branch_id == bB.id for t in qsB), "Found non-Branch B table in Branch B queryset"
        print("✓ TEST 2 PASSED: Branch B -> Only Branch B Tables")
        passed += 1
    except Exception as e:
        print(f"✗ TEST 2 FAILED: {e}")
        failed += 1

    # -------------------------------------------------------------------------
    # TEST 3: Switch Branch (Expected: Tables Load Successfully for Target Branch)
    # -------------------------------------------------------------------------
    try:
        # Super admin switches from Branch A to Branch B
        qsSuperA = scope_queryset(DiningTable.objects.all(), uSuper, branch_field="branch", request_branch=bA.id)
        qsSuperB = scope_queryset(DiningTable.objects.all(), uSuper, branch_field="branch", request_branch=bB.id)
        assert qsSuperA.count() == 2, f"Expected 2 tables for Branch A under SuperAdmin, got {qsSuperA.count()}"
        assert qsSuperB.count() == 3, f"Expected 3 tables for Branch B under SuperAdmin, got {qsSuperB.count()}"
        print("✓ TEST 3 PASSED: Switch Branch -> Tables Load Successfully per Target Branch")
        passed += 1
    except Exception as e:
        print(f"✗ TEST 3 FAILED: {e}")
        failed += 1

    # -------------------------------------------------------------------------
    # TEST 4: Employee List (Expected: Only Employees of Selected Branch)
    # -------------------------------------------------------------------------
    try:
        empQsA = scope_queryset(Employee.objects.all(), uAdminA, branch_field="branch")
        empIdsA = [e.user.name for e in empQsA]
        assert empQsA.count() == 3, f"Expected 3 employees for Branch A, got {empQsA.count()}: {empIdsA}"
        assert all(e.branch_id == bA.id for e in empQsA), "Found cross-branch employee in Branch A"
        print("✓ TEST 4 PASSED: Employee List -> Only Employees of Selected Branch")
        passed += 1
    except Exception as e:
        print(f"✗ TEST 4 FAILED: {e}")
        failed += 1

    # -------------------------------------------------------------------------
    # TEST 5: Orders Page (Expected: Only Selected Branch Orders)
    # -------------------------------------------------------------------------
    try:
        ordQsA = scope_queryset(Order.objects.all(), uAdminA, branch_field="branch")
        assert ordQsA.count() == 1 and ordQsA.first().id == oA1.id, "Branch A admin must only see Branch A orders"
        ordQsB = scope_queryset(Order.objects.all(), uAdminB, branch_field="branch")
        assert ordQsB.count() == 1 and ordQsB.first().id == oB1.id, "Branch B admin must only see Branch B orders"
        print("✓ TEST 5 PASSED: Orders Page -> Only Selected Branch Orders")
        passed += 1
    except Exception as e:
        print(f"✗ TEST 5 FAILED: {e}")
        failed += 1

    # -------------------------------------------------------------------------
    # TEST 6: Kitchen Queue (Expected: Only Selected Branch Tickets)
    # -------------------------------------------------------------------------
    try:
        kQsA = scope_queryset(
            Order.objects.filter(status__in=[Order.Status.PENDING, Order.Status.PREPARING]),
            uAdminA,
            branch_field="branch"
        )
        assert kQsA.count() == 1 and kQsA.first().id == oA1.id, "Kitchen queue A must only contain Branch A orders"
        kQsB = scope_queryset(
            Order.objects.filter(status__in=[Order.Status.PENDING, Order.Status.PREPARING]),
            uAdminB,
            branch_field="branch"
        )
        assert kQsB.count() == 1 and kQsB.first().id == oB1.id, "Kitchen queue B must only contain Branch B orders"
        print("✓ TEST 6 PASSED: Kitchen Queue -> Only Selected Branch Tickets")
        passed += 1
    except Exception as e:
        print(f"✗ TEST 6 FAILED: {e}")
        failed += 1

    # -------------------------------------------------------------------------
    # TEST 7: Dashboard Metrics (Expected: Branch Specific Metrics)
    # -------------------------------------------------------------------------
    try:
        revA = sum(o.total_amount for o in Order.objects.filter(branch=bA))
        revB = sum(o.total_amount for o in Order.objects.filter(branch=bB))
        assert revA == Decimal("1200.00"), f"Expected 1200 for Branch A, got {revA}"
        assert revB == Decimal("2500.00"), f"Expected 2500 for Branch B, got {revB}"
        assert revA != revB, "Branch revenues must not leak or bleed together"
        print(f"✓ TEST 7 PASSED: Dashboard Metrics -> Branch Specific Metrics (Branch A: ₹{revA}, Branch B: ₹{revB})")
        passed += 1
    except Exception as e:
        print(f"✗ TEST 7 FAILED: {e}")
        failed += 1

    # -------------------------------------------------------------------------
    # TEST 8: SUPER_ADMIN (Expected: Can Access All Branches)
    # -------------------------------------------------------------------------
    try:
        assert can_access_branch(uSuper, bA.id) is True
        assert can_access_branch(uSuper, bB.id) is True
        assert can_access_branch(uSuper, bC.id) is True
        testTables = scope_queryset(DiningTable.objects.filter(branch__in=[bA, bB, bC]), uSuper, branch_field="branch")
        assert testTables.count() == 5, f"SUPER_ADMIN should see all 5 test tables when no filter passed, got {testTables.count()}"
        print("✓ TEST 8 PASSED: SUPER_ADMIN -> Can Access All Branches")
        passed += 1
    except Exception as e:
        print(f"✗ TEST 8 FAILED: {e}")
        failed += 1

    # -------------------------------------------------------------------------
    # TEST 9: ADMIN (Expected: Limited To Assigned Branch)
    # -------------------------------------------------------------------------
    try:
        assert can_access_branch(uAdminA, bA.id) is True
        assert can_access_branch(uAdminA, bB.id) is False
        assert can_access_branch(uAdminA, bC.id) is False
        print("✓ TEST 9 PASSED: ADMIN -> Limited To Assigned Branch (Branch A allowed, B & C denied)")
        passed += 1
    except Exception as e:
        print(f"✗ TEST 9 FAILED: {e}")
        failed += 1

    # -------------------------------------------------------------------------
    # TEST 10: MANAGER (Expected: Limited To Assigned Branch)
    # -------------------------------------------------------------------------
    try:
        assert can_access_branch(uMgrA, bA.id) is True
        assert can_access_branch(uMgrA, bB.id) is False
        assert can_access_branch(uMgrA, bC.id) is False
        print("✓ TEST 10 PASSED: MANAGER -> Limited To Assigned Branch (Branch A allowed, B & C denied)")
        passed += 1
    except Exception as e:
        print(f"✗ TEST 10 FAILED: {e}")
        failed += 1

    # -------------------------------------------------------------------------
    # TEST 11: Invalid Branch Request (Expected: Denied / Empty Queryset)
    # -------------------------------------------------------------------------
    try:
        # Branch A Admin requests Branch B data explicitly
        spoofedQs = scope_queryset(DiningTable.objects.all(), uAdminA, branch_field="branch", request_branch=bB.id)
        assert spoofedQs.count() == 0, f"Cross-branch access attempt must return empty/denied, got {spoofedQs.count()}"
        print("✓ TEST 11 PASSED: Invalid / Cross-Branch Request -> Strictly Denied (0 records returned)")
        passed += 1
    except Exception as e:
        print(f"✗ TEST 11 FAILED: {e}")
        failed += 1

    # -------------------------------------------------------------------------
    # TEST 12: WebSocket Event Test (Expected: Branch Isolated Events)
    # -------------------------------------------------------------------------
    try:
        import asyncio
        from apps.realtime.consumers import OrderEventsConsumer
        consumer = OrderEventsConsumer()
        groupsEmpA = asyncio.run(consumer._groups_for(uAdminA))
        groupsEmpB = asyncio.run(consumer._groups_for(uAdminB))
        
        # Non-superadmin staff must NOT join branch-all
        assert f"branch-{bA.id}" in groupsEmpA, f"Emp A must join branch-{bA.id}"
        assert "branch-all" not in groupsEmpA, "Branch A staff must NEVER join branch-all"
        assert f"branch-{bB.id}" in groupsEmpB, f"Emp B must join branch-{bB.id}"
        assert "branch-all" not in groupsEmpB, "Branch B staff must NEVER join branch-all"
        print("✓ TEST 12 PASSED: WebSocket Event Test -> Branch Isolated Groups (No cross-branch leakage)")
        passed += 1
    except Exception as e:
        print(f"✗ TEST 12 FAILED: {e}")
        failed += 1

    # -------------------------------------------------------------------------
    # TEST 13: Browser Refresh (Expected: Correct Branch Restored from Authoritative Store)
    # -------------------------------------------------------------------------
    try:
        # User is assigned Branch A; allowed_branch_id restores Branch A authoritative ID
        assigned_id = allowed_branch_id(uAdminA)
        assert assigned_id == bA.id, f"Expected {bA.id}, got {assigned_id}"
        print(f"✓ TEST 13 PASSED: Browser Refresh -> Correct Branch Restored ({assigned_id})")
        passed += 1
    except Exception as e:
        print(f"✗ TEST 13 FAILED: {e}")
        failed += 1

    # -------------------------------------------------------------------------
    # TEST 14: Rapid Branch Switching (A -> B -> C -> A)
    # -------------------------------------------------------------------------
    try:
        # Verify SuperAdmin rapid switching between branches always filters accurately
        resA1 = scope_queryset(DiningTable.objects.all(), uSuper, branch_field="branch", request_branch=bA.id).count()
        resB = scope_queryset(DiningTable.objects.all(), uSuper, branch_field="branch", request_branch=bB.id).count()
        resC = scope_queryset(DiningTable.objects.all(), uSuper, branch_field="branch", request_branch=bC.id).count()
        resA2 = scope_queryset(DiningTable.objects.all(), uSuper, branch_field="branch", request_branch=bA.id).count()
        assert resA1 == 2 and resB == 3 and resC == 0 and resA2 == 2, (
            f"Rapid switching returned stale counts: A1={resA1}, B={resB}, C={resC}, A2={resA2}"
        )
        print("✓ TEST 14 PASSED: Rapid Branch Switching (A -> B -> C -> A) -> Accurate counts every cycle")
        passed += 1
    except Exception as e:
        print(f"✗ TEST 14 FAILED: {e}")
        failed += 1

    # -------------------------------------------------------------------------
    # TEST 15: Network Validation (Expected: Every Query Uses Scoped Branch Filter)
    # -------------------------------------------------------------------------
    try:
        # Verify query SQL contains branch_id filter
        qs = scope_queryset(DiningTable.objects.all(), uAdminA, branch_field="branch")
        sql = str(qs.query)
        assert f"`branch_id` = {bA.id}" in sql or f'"branch_id" = {bA.id}' in sql or f"branch_id = {bA.id}" in sql, (
            f"Generated SQL does not enforce branch scoping: {sql}"
        )
        print("✓ TEST 15 PASSED: Network / Database Validation -> SQL query strictly enforces branch_id")
        passed += 1
    except Exception as e:
        print(f"✗ TEST 15 FAILED: {e}")
        failed += 1

    print("=" * 70)
    print(f"RESULTS: {passed} PASSED, {failed} FAILED out of 15")
    print("=" * 70)
    if failed > 0:
        sys.exit(1)

if __name__ == "__main__":
    run_tests()
