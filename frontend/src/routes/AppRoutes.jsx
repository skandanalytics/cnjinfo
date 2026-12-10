import React, { Suspense, lazy } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import ProtectedRoute from './ProtectedRoute';
import AdminRoute from './AdminRoute';
import AdminOnlyRoute from './AdminOnlyRoute';
import FeatureProtectedRoute from './FeatureProtectedRoute';

// Core public auth / landing pages (loaded synchronously for instant First Contentful Paint)
import Splash from '../pages/auth/Splash';
import Welcome from '../pages/customer/Welcome';
import CustomerLogin from '../pages/customer/CustomerLogin';
import Login from '../pages/auth/Login';
import Signup from '../pages/auth/Signup';
import Home from '../pages/customer/Home';

// Lazy-loaded Customer Pages
const FoodDetails = lazy(() => import('../pages/customer/FoodDetails'));
const Cart = lazy(() => import('../pages/customer/Cart'));
const Checkout = lazy(() => import('../pages/customer/Checkout'));
const Payment = lazy(() => import('../pages/customer/Payment'));
const OrderConfirmation = lazy(() => import('../pages/customer/OrderConfirmation'));
const OrderHistory = lazy(() => import('../pages/customer/OrderHistory'));
const OrderTracking = lazy(() => import('../pages/customer/OrderTracking'));
const DisplayBoard = lazy(() => import('../pages/customer/DisplayBoard'));

// Lazy-loaded Admin & Employee Pages
const Dashboard = lazy(() => import('../pages/admin/Dashboard'));
const Orders = lazy(() => import('../pages/admin/Orders'));
const Tables = lazy(() => import('../pages/admin/Tables'));
const Menus = lazy(() => import('../pages/admin/Menus'));
const MenuEditor = lazy(() => import('../pages/admin/MenuEditor'));
const Kitchen = lazy(() => import('../pages/admin/Kitchen'));
const Users = lazy(() => import('../pages/admin/Users'));
const Inventory = lazy(() => import('../pages/admin/Inventory'));
const Branches = lazy(() => import('../pages/admin/Branches'));
const Offers = lazy(() => import('../pages/admin/Offers'));
const Analytics = lazy(() => import('../pages/admin/Analytics'));
const Settings = lazy(() => import('../pages/admin/Settings'));
const Pos = lazy(() => import('../pages/admin/Pos'));
const EmployeeDashboard = lazy(() => import('../pages/employee/EmployeeDashboard'));
const DatabaseConsole = lazy(() => import('../pages/db/Database'));
const DevAdminLogin = lazy(() => import('../pages/dev-admin/DevAdminLogin'));
const DevControlCenter = lazy(() => import('../pages/dev-admin/DevControlCenter'));

const RouteLoadingFallback = () => (
  <div className="min-h-[50vh] flex items-center justify-center p-6 text-gray-500 text-sm">
    <div className="flex flex-col items-center gap-2">
      <div className="w-6 h-6 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin" />
      <span>Loading...</span>
    </div>
  </div>
);

export const AppRoutes = () => {
  return (
    <Suspense fallback={<RouteLoadingFallback />}>
      <Routes>
        {/* Onboarding & Auth */}
        <Route path="/dev-admin/login" element={<DevAdminLogin />} />
        <Route path="/dev-admin" element={<DevControlCenter />} />
        <Route path="/dev-admin/restaurants" element={<DevControlCenter initialTab="details" />} />
        <Route path="/dev-admin/databases" element={<DevControlCenter initialTab="databases" />} />
        <Route path="/dev-admin/*" element={<DevControlCenter />} />
        <Route path="/" element={<Splash />} />
        <Route path="/customer/welcome" element={<Welcome />} />
        <Route path="/customer/login" element={<CustomerLogin />} />
        <Route path="/welcome" element={<Welcome />} />
        <Route path="/login" element={<Navigate to="/admin/login" replace />} />
        <Route path="/admin/login" element={<Login />} />
        <Route path="/signup" element={<Signup />} />

        {/* Customer Pages (Open to Guests) */}
        <Route path="/customer/home" element={<Home />} />
        <Route path="/customer/food/:id" element={<FoodDetails />} />
        <Route path="/customer/cart" element={<Cart />} />
        <Route path="/customer/checkout" element={<Checkout />} />
        <Route path="/customer/payment" element={<Payment />} />
        <Route path="/customer/order-confirmation" element={<OrderConfirmation />} />
        <Route path="/customer/orders" element={<OrderHistory />} />
        <Route path="/customer/order-tracking" element={<OrderTracking />} />
        <Route path="/customer/order-tracking/:orderId" element={<OrderTracking />} />
        <Route path="/customer/display-board" element={<DisplayBoard />} />
        <Route path="/display-board" element={<DisplayBoard />} />

        {/* Admin/Employee Protected Pages */}
        <Route path="/admin/dashboard" element={
          <AdminOnlyRoute>
            <FeatureProtectedRoute featureKey="core.dashboard" featureName="Dashboard">
              <Dashboard />
            </FeatureProtectedRoute>
          </AdminOnlyRoute>
        } />
        <Route path="/admin/employee-dashboard" element={
          <AdminRoute>
            <FeatureProtectedRoute featureKey="core.dashboard" featureName="Dashboard">
              <EmployeeDashboard />
            </FeatureProtectedRoute>
          </AdminRoute>
        } />
        <Route path="/employee/dashboard" element={
          <AdminRoute>
            <FeatureProtectedRoute featureKey="core.dashboard" featureName="Dashboard">
              <EmployeeDashboard />
            </FeatureProtectedRoute>
          </AdminRoute>
        } />
        <Route path="/employee/tables" element={
          <AdminRoute>
            <FeatureProtectedRoute featureKey="core.tables" featureName="Tables">
              <Tables />
            </FeatureProtectedRoute>
          </AdminRoute>
        } />
        <Route path="/admin/pos" element={
          <AdminRoute>
            <FeatureProtectedRoute featureKey="core.take_orders" featureName="Take Orders">
              <Pos />
            </FeatureProtectedRoute>
          </AdminRoute>
        } />
        <Route path="/employee/pos" element={
          <AdminRoute>
            <FeatureProtectedRoute featureKey="core.take_orders" featureName="Take Orders">
              <Pos />
            </FeatureProtectedRoute>
          </AdminRoute>
        } />
        <Route path="/admin/orders" element={
          <AdminRoute>
            <FeatureProtectedRoute featureKey="core.orders" featureName="Orders">
              <Orders />
            </FeatureProtectedRoute>
          </AdminRoute>
        } />
        <Route path="/employee/orders" element={
          <AdminRoute>
            <FeatureProtectedRoute featureKey="core.orders" featureName="Orders">
              <Orders />
            </FeatureProtectedRoute>
          </AdminRoute>
        } />
        <Route path="/employee/kitchen" element={
          <AdminRoute>
            <FeatureProtectedRoute featureKey="kitchen.queue" featureName="Kitchen Queue">
              <Kitchen />
            </FeatureProtectedRoute>
          </AdminRoute>
        } />
        <Route path="/employee/menu-availability" element={
          <AdminRoute>
            <FeatureProtectedRoute featureKey="core.menu_availability" featureName="Menu Availability">
              <Inventory />
            </FeatureProtectedRoute>
          </AdminRoute>
        } />
        <Route path="/employee/inventory" element={<Navigate to="/employee/menu-availability" replace />} />
        <Route path="/admin/tables" element={
          <AdminRoute>
            <FeatureProtectedRoute featureKey="core.tables" featureName="Tables">
              <Tables />
            </FeatureProtectedRoute>
          </AdminRoute>
        } />
        <Route path="/admin/menus" element={
          <AdminOnlyRoute>
            <FeatureProtectedRoute featureKey="core.menu_management" featureName="Menu Management">
              <MenuEditor />
            </FeatureProtectedRoute>
          </AdminOnlyRoute>
        } />
        <Route path="/admin/menus/:menuId" element={
          <AdminOnlyRoute>
            <FeatureProtectedRoute featureKey="core.menu_management" featureName="Menu Management">
              <MenuEditor />
            </FeatureProtectedRoute>
          </AdminOnlyRoute>
        } />
        <Route path="/admin/kitchen" element={
          <AdminRoute>
            <FeatureProtectedRoute featureKey="kitchen.queue" featureName="Kitchen Queue">
              <Kitchen />
            </FeatureProtectedRoute>
          </AdminRoute>
        } />
        <Route path="/admin/users" element={
          <AdminOnlyRoute>
            <FeatureProtectedRoute featureKey="workforce.employees" featureName="Employee Management">
              <Users />
            </FeatureProtectedRoute>
          </AdminOnlyRoute>
        } />
        <Route path="/admin/menu-availability" element={
          <AdminRoute>
            <FeatureProtectedRoute featureKey="core.menu_availability" featureName="Menu Availability">
              <Inventory />
            </FeatureProtectedRoute>
          </AdminRoute>
        } />
        <Route path="/admin/inventory" element={<Navigate to="/admin/menu-availability" replace />} />
        <Route path="/admin/branches" element={
          <AdminOnlyRoute>
            <FeatureProtectedRoute featureKey="core.branch_management" featureName="Branch Management">
              <Branches />
            </FeatureProtectedRoute>
          </AdminOnlyRoute>
        } />
        <Route path="/admin/offers" element={
          <AdminOnlyRoute>
            <FeatureProtectedRoute featureKey="engage.coupons" featureName="Coupons">
              <Offers />
            </FeatureProtectedRoute>
          </AdminOnlyRoute>
        } />
        <Route path="/admin/reports" element={
          <AdminOnlyRoute>
            <FeatureProtectedRoute featureKey="report.reports" featureName="Reports">
              <Analytics />
            </FeatureProtectedRoute>
          </AdminOnlyRoute>
        } />
        <Route path="/admin/analytics" element={
          <AdminOnlyRoute>
            <FeatureProtectedRoute featureKey="report.analytics" featureName="Analytics">
              <Analytics />
            </FeatureProtectedRoute>
          </AdminOnlyRoute>
        } />
        <Route path="/admin/settings" element={
          <AdminOnlyRoute>
            <Settings />
          </AdminOnlyRoute>
        } />

        <Route path="/db" element={<DatabaseConsole />} />

        {/* Catch-all */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
};
export default AppRoutes;
