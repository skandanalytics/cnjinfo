import axios from 'axios';
import { API_BASE_URL } from '../config/apiConfig';

const DEV_TOKEN_KEY = 'foodie_dev_token';
const DEV_REFRESH_KEY = 'foodie_dev_refresh';
const DEV_USER_KEY = 'foodie_dev_user';

const devApi = axios.create({
  baseURL: API_BASE_URL.replace(/\/+$/, ''),
  headers: {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  },
  timeout: 30000,
});

devApi.interceptors.request.use((config) => {
  const token = sessionStorage.getItem(DEV_TOKEN_KEY) || localStorage.getItem(DEV_TOKEN_KEY);
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

devApi.interceptors.response.use(
  (res) => res,
  async (err) => {
    const original = err.config;
    if (err.response?.status === 401 && original && !original._retry && !original.url?.includes('/dev-admin/auth/')) {
      original._retry = true;
      const refresh = sessionStorage.getItem(DEV_REFRESH_KEY) || localStorage.getItem(DEV_REFRESH_KEY);
      if (refresh) {
        try {
          const r = await axios.post(`${API_BASE_URL.replace(/\/+$/, '')}/dev-admin/auth/refresh/`, { refresh });
          sessionStorage.setItem(DEV_TOKEN_KEY, r.data.access);
          localStorage.setItem(DEV_TOKEN_KEY, r.data.access);
          if (r.data.refresh) {
            sessionStorage.setItem(DEV_REFRESH_KEY, r.data.refresh);
            localStorage.setItem(DEV_REFRESH_KEY, r.data.refresh);
          }
          original.headers.Authorization = `Bearer ${r.data.access}`;
          return devApi(original);
        } catch {
          clearDevSession();
        }
      }
    }
    return Promise.reject(err);
  }
);

export function getDevToken() {
  return sessionStorage.getItem(DEV_TOKEN_KEY) || localStorage.getItem(DEV_TOKEN_KEY) || '';
}

export function getDevUser() {
  try {
    const raw = sessionStorage.getItem(DEV_USER_KEY) || localStorage.getItem(DEV_USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function setDevSession(access, refresh, developer) {
  sessionStorage.setItem(DEV_TOKEN_KEY, access);
  localStorage.setItem(DEV_TOKEN_KEY, access);
  if (refresh) {
    sessionStorage.setItem(DEV_REFRESH_KEY, refresh);
    localStorage.setItem(DEV_REFRESH_KEY, refresh);
  }
  if (developer) {
    const s = JSON.stringify(developer);
    sessionStorage.setItem(DEV_USER_KEY, s);
    localStorage.setItem(DEV_USER_KEY, s);
  }
}

export function clearDevSession() {
  [DEV_TOKEN_KEY, DEV_REFRESH_KEY, DEV_USER_KEY].forEach((k) => {
    sessionStorage.removeItem(k);
    localStorage.removeItem(k);
  });
}

export const devAdminService = {
  login: async (username, password) => {
    const res = await devApi.post('/dev-admin/auth/login/', { username, password });
    setDevSession(res.data.access, res.data.refresh, res.data.developer);
    return res.data;
  },
  me: async () => (await devApi.get('/dev-admin/auth/me/')).data,
  getCatalog: async () => (await devApi.get('/dev-admin/catalog/')).data,

  // Restaurants & Provisioning
  listRestaurants: async (params = {}) => (await devApi.get('/dev-admin/restaurants/', { params })).data,
  createRestaurant: async (payload) => (await devApi.post('/dev-admin/restaurants/', payload)).data,
  getRestaurant: async (id) => (await devApi.get(`/dev-admin/restaurants/${id}/`)).data,
  updateRestaurant: async (id, payload) => (await devApi.patch(`/dev-admin/restaurants/${id}/`, payload)).data,
  activateRestaurant: async (id) => (await devApi.post(`/dev-admin/restaurants/${id}/activate/`)).data,
  suspendRestaurant: async (id) => (await devApi.post(`/dev-admin/restaurants/${id}/suspend/`)).data,
  validateRestaurant: async (id) => (await devApi.post(`/dev-admin/restaurants/${id}/validate/`)).data,
  provisionRestaurant: async (id, ownerPassword = '') =>
    (await devApi.post(`/dev-admin/restaurants/${id}/provision/`, ownerPassword ? { owner_password: ownerPassword } : {})).data,
  retryProvision: async (id, ownerPassword = '') =>
    (await devApi.post(`/dev-admin/restaurants/${id}/retry-provision/`, ownerPassword ? { owner_password: ownerPassword } : {})).data,
  archiveRestaurant: async (id) => (await devApi.post(`/dev-admin/restaurants/${id}/archive/`)).data,
  sendCredentialsEmail: async (id, payload = {}) =>
    (await devApi.post(`/dev-admin/restaurants/${id}/send-credentials-email/`, payload)).data,

  // Owner
  getOwner: async (id) => (await devApi.get(`/dev-admin/restaurants/${id}/owner/`)).data,
  resetOwnerPassword: async (id, new_password) =>
    (await devApi.post(`/dev-admin/restaurants/${id}/owner/reset-password/`, { new_password })).data,
  generateTempPassword: async (id) =>
    (await devApi.post(`/dev-admin/restaurants/${id}/owner/generate-temp-password/`)).data,
  forcePasswordChange: async (id) =>
    (await devApi.post(`/dev-admin/restaurants/${id}/owner/force-password-change/`)).data,
  unlockOwner: async (id) => (await devApi.post(`/dev-admin/restaurants/${id}/owner/unlock/`)).data,

  // Features
  getFeatures: async (id) => (await devApi.get(`/dev-admin/restaurants/${id}/features/`)).data,
  updateFeatures: async (id, features) => (await devApi.patch(`/dev-admin/restaurants/${id}/features/`, { features })).data,
  applyTemplate: async (id, template_code) =>
    (await devApi.post(`/dev-admin/restaurants/${id}/features/apply-template/`, { template_code })).data,

  // Subscription & Pricing
  getSubscription: async (id) => (await devApi.get(`/dev-admin/restaurants/${id}/subscription/`)).data,
  updateSubscription: async (id, payload) => (await devApi.patch(`/dev-admin/restaurants/${id}/subscription/`, payload)).data,
  renewSubscription: async (id, billing_cycle) =>
    (await devApi.post(`/dev-admin/restaurants/${id}/subscription/renew/`, { billing_cycle })).data,
  extendSubscription: async (id, days) =>
    (await devApi.post(`/dev-admin/restaurants/${id}/subscription/extend/`, { days })).data,
  upgradeSubscription: async (id, template_code) =>
    (await devApi.post(`/dev-admin/restaurants/${id}/subscription/upgrade/`, { template_code })).data,
  downgradeSubscription: async (id, template_code) =>
    (await devApi.post(`/dev-admin/restaurants/${id}/subscription/downgrade/`, { template_code })).data,
  getPricing: async (id) => (await devApi.get(`/dev-admin/restaurants/${id}/pricing/`)).data,
  updatePricing: async (id, features) => (await devApi.patch(`/dev-admin/restaurants/${id}/pricing/`, { features })).data,

  // Limits, Branding, Notes, Audit Logs
  getLimits: async (id) => (await devApi.get(`/dev-admin/restaurants/${id}/limits/`)).data,
  updateLimits: async (id, payload) => (await devApi.patch(`/dev-admin/restaurants/${id}/limits/`, payload)).data,
  getBranding: async (id) => (await devApi.get(`/dev-admin/restaurants/${id}/branding/`)).data,
  updateBranding: async (id, payload) => (await devApi.patch(`/dev-admin/restaurants/${id}/branding/`, payload)).data,
  getNotes: async (id) => (await devApi.get(`/dev-admin/restaurants/${id}/notes/`)).data,
  addNote: async (id, tag, note) => (await devApi.post(`/dev-admin/restaurants/${id}/notes/`, { tag, note })).data,
  getAuditLogs: async (id) => (await devApi.get(`/dev-admin/restaurants/${id}/audit-logs/`)).data,

  // Database Management
  listDatabases: async () => (await devApi.get('/dev-admin/databases/')).data,
  backupDatabase: async (dbId) => (await devApi.post(`/dev-admin/databases/${dbId}/backup/`)).data,
  restoreDatabase: async (dbId) => (await devApi.post(`/dev-admin/databases/${dbId}/restore/`)).data,
  archiveDatabase: async (dbId) => (await devApi.post(`/dev-admin/databases/${dbId}/archive/`)).data,
};
