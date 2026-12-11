import os
import socket
from datetime import timedelta
from pathlib import Path

import pymysql
from dotenv import load_dotenv

pymysql.version_info = (2, 2, 7, "final", 0)  # satisfy Django's mysqlclient version check
pymysql.install_as_MySQLdb()

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")


def env_bool(name, default=False):
    return os.getenv(name, str(default)).strip().lower() in {"1", "true", "yes", "on"}


def env_list(name, default=""):
    return [x.strip() for x in os.getenv(name, default).split(",") if x.strip()]


DEBUG = env_bool("DEBUG", False)

SECRET_KEY = os.getenv("SECRET_KEY", "")
if not SECRET_KEY:
    if DEBUG:
        SECRET_KEY = "dev-only-insecure-key-do-not-use-in-production"
    else:
        raise RuntimeError("SECRET_KEY environment variable is required when DEBUG is off.")

allowed_hosts_raw = os.getenv("DJANGO_ALLOWED_HOSTS") or os.getenv("ALLOWED_HOSTS", "")
if allowed_hosts_raw:
    ALLOWED_HOSTS = [x.strip() for x in allowed_hosts_raw.split(",") if x.strip()]
    if "*" not in ALLOWED_HOSTS and DEBUG:
        ALLOWED_HOSTS.append("*")
else:
    ALLOWED_HOSTS = ["*"]

INSTALLED_APPS = [
    "apps.orders",
    "daphne",
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "corsheaders",
    "rest_framework",
    "rest_framework_simplejwt",
    "rest_framework_simplejwt.token_blacklist",
    "django_filters",
    "channels",
    "apps.accounts",
    "apps.branches",
    "apps.menu",
    "apps.inventory",
    "apps.carts",
    "apps.coupons",
    "apps.payments",
    "apps.billing",
    "apps.audit",
    "apps.saas_control",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "corsheaders.middleware.CorsMiddleware",
    "apps.saas_control.middleware.TenantRoutingMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "config.request_logging.BranchAuditLoggingMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"

TEMPLATES = [{
    "BACKEND": "django.template.backends.django.DjangoTemplates",
    "DIRS": [],
    "APP_DIRS": True,
    "OPTIONS": {
        "context_processors": [
            "django.template.context_processors.request",
            "django.contrib.auth.context_processors.auth",
            "django.contrib.messages.context_processors.messages",
        ],
    },
}]

WSGI_APPLICATION = "config.wsgi.application"
ASGI_APPLICATION = "config.asgi.application"

# Operating Mode: 'centralized' or 'local' (default: local)
FOODIE_MODE = (os.getenv("FOODIE_MODE") or os.getenv("APP_MODE") or "local").strip().lower()
IS_CENTRALIZED_MODE = FOODIE_MODE == "centralized"
IS_LOCAL_MODE = FOODIE_MODE == "local"

# MySQL 8 is the primary operational database, with sqlite3 supported for portable testing.
raw_db_engine = os.getenv("DB_ENGINE", "django.db.backends.mysql").strip()
if "sqlite" in raw_db_engine.lower():
    DB_ENGINE = "django.db.backends.sqlite3"
    DATABASES = {
        "default": {
            "ENGINE": DB_ENGINE,
            "NAME": BASE_DIR / (os.getenv("DB_NAME", "db.sqlite3")),
        },
        "master": {
            "ENGINE": DB_ENGINE,
            "NAME": BASE_DIR / (os.getenv("MASTER_DB_NAME", "master.sqlite3")),
        },
    }
    DATABASE_ROUTERS = ["apps.saas_control.db_router.TenantDatabaseRouter"]
else:
    if raw_db_engine.lower() in ("mysql", "mariadb") or raw_db_engine == "django.db.backends.mysql":
        DB_ENGINE = "django.db.backends.mysql"
    elif raw_db_engine.lower() in ("postgresql", "postgres"):
        DB_ENGINE = "django.db.backends.postgresql"
    else:
        DB_ENGINE = raw_db_engine

    # Always default to local MySQL unless explicitly overridden by DB_HOST
    default_db_host = "127.0.0.1"
    default_db_user = "foodie_user" if IS_CENTRALIZED_MODE else "root"

    DATABASES = {
        "default": {
            "ENGINE": DB_ENGINE,
            "NAME": os.getenv("DB_NAME", "foodie_db"),
            "USER": os.getenv("DB_USER", default_db_user),
            "PASSWORD": os.getenv("DB_PASSWORD", ""),
            "HOST": os.getenv("DB_HOST", default_db_host),
            "PORT": os.getenv("DB_PORT", "3306"),
            "OPTIONS": {"charset": "utf8mb4", "init_command": "SET sql_mode='STRICT_TRANS_TABLES'"},
            # Daphne/ASGI serves each request on a thread-pool worker. Persistent
            # connections (CONN_MAX_AGE > 0) are pinned to those threads and are not
            # returned the way they are under sync WSGI, so they accumulate until
            # MySQL hits max_connections. Close after every request.
            "CONN_MAX_AGE": 0,
            "TEST": {"NAME": os.getenv("DB_TEST_NAME", "test_foodie_db")},
        },
        "master": {
            "ENGINE": DB_ENGINE,
            "NAME": os.getenv("MASTER_DB_NAME", "foodie_master"),
            "USER": os.getenv("MASTER_DB_USER", os.getenv("DB_USER", default_db_user)),
            "PASSWORD": os.getenv("MASTER_DB_PASSWORD", os.getenv("DB_PASSWORD", "")),
            "HOST": os.getenv("MASTER_DB_HOST", os.getenv("DB_HOST", default_db_host)),
            "PORT": os.getenv("MASTER_DB_PORT", os.getenv("DB_PORT", "3306")),
            "OPTIONS": {"charset": "utf8mb4", "init_command": "SET sql_mode='STRICT_TRANS_TABLES'"},
            "CONN_MAX_AGE": 0,
            "TEST": {"NAME": os.getenv("MASTER_DB_TEST_NAME", "test_foodie_master")},
        },
    }

DATABASE_ROUTERS = ["apps.saas_control.db_router.TenantDatabaseRouter"]

# Print sanitized startup summary to console
if os.getenv("RUN_MAIN") == "true":
    db_target = f"{DATABASES['default']['HOST']}:{DATABASES['default'].get('PORT', '3306')}/{DATABASES['default']['NAME']}"
    print(f"[Foodie Backend] Mode: {FOODIE_MODE.upper()} | DB: {db_target} (User: {DATABASES['default']['USER']})")

AUTH_USER_MODEL = "accounts.User"

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator"},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

LANGUAGE_CODE = "en-us"
TIME_ZONE = "Asia/Kolkata"
USE_I18N = True
USE_TZ = True

STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
MEDIA_URL = "/media/"
MEDIA_ROOT = BASE_DIR / "media"

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# CORS & CSRF Configuration
CORS_ALLOW_ALL_ORIGINS = env_bool("CORS_ALLOW_ALL_ORIGINS", default=True)
CORS_ORIGIN_ALLOW_ALL = CORS_ALLOW_ALL_ORIGINS
CORS_ALLOW_CREDENTIALS = True

# Allow any LAN / Wi-Fi IP on port 5173 or other dev ports (e.g. 192.168.x.x, 10.x.x.x)
CORS_ALLOWED_ORIGIN_REGEXES = [
    r"^http://127\.0\.0\.1:\d+$",
    r"^http://localhost:\d+$",
    r"^http://192\.168\.\d+\.\d+(:\d+)?$",
    r"^http://10\.\d+\.\d+\.\d+(:\d+)?$",
    r"^http://172\.(1[6-9]|2\d|3[01])\.\d+\.\d+(:\d+)?$",
]

cors_origins_env = env_list("CORS_ALLOWED_ORIGINS")
if cors_origins_env:
    CORS_ALLOWED_ORIGINS = cors_origins_env
else:
    CORS_ALLOWED_ORIGINS = [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://192.168.1.15:5173",
        "http://192.168.150.171:5173",
        "http://192.168.68.102:5173",
    ]

CORS_ALLOW_HEADERS = [
    "accept",
    "accept-encoding",
    "authorization",
    "content-type",
    "dnt",
    "origin",
    "user-agent",
    "x-csrftoken",
    "x-requested-with",
    "x-guest-token",
    "x-branch-id",
    "x-restaurant-code",
]

CSRF_TRUSTED_ORIGINS = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://192.168.1.15:5173",
    "http://192.168.150.171:5173",
    "http://192.168.68.102:5173",
]
csrf_trusted_env = env_list("CSRF_TRUSTED_ORIGINS")
if csrf_trusted_env:
    for o in csrf_trusted_env:
        if o not in CSRF_TRUSTED_ORIGINS:
            CSRF_TRUSTED_ORIGINS.append(o)

# Dynamically discover all local host IPv4 addresses to ensure LAN access works
# smoothly whenever host computer changes Wi-Fi/Ethernet networks
_local_detected_ips = {"127.0.0.1", "localhost"}
try:
    _host_name = socket.gethostname()
    for _ip in socket.gethostbyname_ex(_host_name)[2]:
        _local_detected_ips.add(_ip)
except Exception:
    pass

for _detected_ip in _local_detected_ips:
    for _dev_port in ("5173", "5174", "8000", "3000"):
        _origin = f"http://{_detected_ip}:{_dev_port}"
        if _origin not in CORS_ALLOWED_ORIGINS:
            CORS_ALLOWED_ORIGINS.append(_origin)
        if _origin not in CSRF_TRUSTED_ORIGINS:
            CSRF_TRUSTED_ORIGINS.append(_origin)

REST_FRAMEWORK = {
    "DEFAULT_RENDERER_CLASSES": ("rest_framework.renderers.JSONRenderer",),
    "DEFAULT_METADATA_CLASS": None,
    "DEFAULT_AUTHENTICATION_CLASSES": ("apps.accounts.services.PasswordVersionJWTAuthentication",),
    "DEFAULT_PERMISSION_CLASSES": ("rest_framework.permissions.IsAuthenticated",),
    "DEFAULT_FILTER_BACKENDS": (
        "django_filters.rest_framework.DjangoFilterBackend",
        "rest_framework.filters.SearchFilter",
        "rest_framework.filters.OrderingFilter",
    ),
    "DEFAULT_THROTTLE_CLASSES": (
        "rest_framework.throttling.AnonRateThrottle",
        "rest_framework.throttling.UserRateThrottle",
    ),
    "DEFAULT_THROTTLE_RATES": {
        "anon": "60/minute", "user": "240/minute",
        # OTP send/verify are scoped on those views. Phone keys keep one diner from blocking the LAN;
        # IP caps stay high enough for a shared restaurant network. Old otp_send/otp_verify IP buckets
        # are intentionally unused so leftover hourly locks no longer apply.
        "otp_send_phone": "8/hour",
        "otp_send_ip": "120/hour" if DEBUG else "60/hour",
        "otp_verify_phone": "20/hour",
        "otp_verify_ip": "180/hour" if DEBUG else "80/hour",
        "staff_login": "20/minute", "qr_resolve": "60/minute", "quote": "120/minute",
        "public_menu": "120/minute", "guest_token": "30/hour",
        "db_setup": "60/minute" if DEBUG else "30/hour", "db_reset": "6/hour",
    },
    "EXCEPTION_HANDLER": "config.exceptions.foodie_exception_handler",
}

ALLOW_UNRESTRICTED_ADMIN_CREATION = env_bool("ALLOW_UNRESTRICTED_ADMIN_CREATION", default=True)

# Cache & Live Events
# Single-process development can use InMemoryChannelLayer and LocMemCache.
# Multi-worker or production deployments use Redis (specify REDIS_URL in .env).
REDIS_URL = os.getenv("REDIS_URL", "").strip()
if REDIS_URL:
    CACHES = {
        "default": {
            "BACKEND": "django.core.cache.backends.redis.RedisCache",
            "LOCATION": REDIS_URL,
        }
    }
    CHANNEL_LAYERS = {
        "default": {
            "BACKEND": "channels_redis.core.RedisChannelLayer",
            "CONFIG": {
                "hosts": [REDIS_URL],
            },
        }
    }
else:
    CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}
    CHANNEL_LAYERS = {"default": {"BACKEND": "channels.layers.InMemoryChannelLayer"}}

STAFF_LOGIN_MAX_FAILURES = 5
STAFF_LOGIN_LOCK_SECONDS = 900

SIMPLE_JWT = {
    "ACCESS_TOKEN_LIFETIME": timedelta(hours=8),
    "REFRESH_TOKEN_LIFETIME": timedelta(days=7),
    "ROTATE_REFRESH_TOKENS": True,
    "BLACKLIST_AFTER_ROTATION": True,
    "AUTH_HEADER_TYPES": ("Bearer",),
}

# Green API Configuration
GREEN_API_BASE_URL = os.getenv("GREEN_API_BASE_URL", os.getenv("GREEN_API_HOST", "https://7107.api.greenapi.com")).rstrip("/")
GREEN_API_INSTANCE_ID = os.getenv("GREEN_API_INSTANCE_ID", "")
GREEN_API_TOKEN = os.getenv("GREEN_API_TOKEN", "")
GREEN_API_GROUP_ID = os.getenv("GREEN_API_GROUP_ID", "")

# Foodie OTP Policy
FOODIE_OTP_EXPIRY_MINUTES = int(os.getenv("FOODIE_OTP_EXPIRY_MINUTES", 5))
FOODIE_OTP_MAX_ATTEMPTS = int(os.getenv("FOODIE_OTP_MAX_ATTEMPTS", 5))
FOODIE_OTP_RESEND_COOLDOWN_SECONDS = int(os.getenv("FOODIE_OTP_RESEND_COOLDOWN_SECONDS", 60))
FOODIE_OTP_MAX_RESENDS = int(os.getenv("FOODIE_OTP_MAX_RESENDS", 3))

# OTP Settings mapped to Foodie policy
OTP_LENGTH = 6
OTP_TTL_SECONDS = FOODIE_OTP_EXPIRY_MINUTES * 60
OTP_RESEND_COOLDOWN_SECONDS = FOODIE_OTP_RESEND_COOLDOWN_SECONDS
OTP_MAX_SENDS_PER_HOUR = FOODIE_OTP_MAX_RESENDS + 1
OTP_MAX_VERIFY_ATTEMPTS = FOODIE_OTP_MAX_ATTEMPTS
OTP_PROVIDER = os.getenv("OTP_PROVIDER", "green_api")
LOCAL_DEFAULT_OTP = os.getenv("LOCAL_DEFAULT_OTP", "0000").strip()

# Razorpay (Phase 8). Secrets live on the backend only.
RAZORPAY_KEY_ID = os.getenv("RAZORPAY_KEY_ID", "")
RAZORPAY_KEY_SECRET = os.getenv("RAZORPAY_KEY_SECRET", "")
RAZORPAY_WEBHOOK_SECRET = os.getenv("RAZORPAY_WEBHOOK_SECRET", "")

LOW_STOCK_DEFAULT_THRESHOLD = 5

# Base URL of the customer web app; table QR codes encode "<FRONTEND_BASE_URL>/customer/welcome?qr=<uuid>".
FRONTEND_BASE_URL = os.getenv("FRONTEND_BASE_URL", "http://localhost:5173").rstrip("/")
MAX_IMAGE_UPLOAD_BYTES = 5 * 1024 * 1024

if not DEBUG:
    # Set SECURE_SSL_REDIRECT=True in .env only when production TLS/HTTPS termination is enabled.
    # When deployed to an internal LAN IP or behind an HTTP reverse proxy, leave it as False.
    SECURE_SSL_REDIRECT = env_bool("SECURE_SSL_REDIRECT", False)
    SESSION_COOKIE_SECURE = env_bool("SESSION_COOKIE_SECURE", SECURE_SSL_REDIRECT)
    CSRF_COOKIE_SECURE = env_bool("CSRF_COOKIE_SECURE", SECURE_SSL_REDIRECT)
    if SECURE_SSL_REDIRECT:
        SECURE_HSTS_SECONDS = 31536000
        SECURE_HSTS_INCLUDE_SUBDOMAINS = True
        SECURE_HSTS_PRELOAD = True
    SECURE_CONTENT_TYPE_NOSNIFF = True
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
    X_FRAME_OPTIONS = "DENY"

# Structured Production Logging Configuration (Phase 14)
LOGS_DIR = BASE_DIR / "logs"
LOGS_DIR.mkdir(parents=True, exist_ok=True)

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {
        "verbose": {
            "format": "[{asctime}] {levelname} [{name}:{lineno}] {message}",
            "style": "{",
        },
        "simple": {
            "format": "{levelname} {message}",
            "style": "{",
        },
    },
    "handlers": {
        "console": {
            "level": "INFO",
            "class": "logging.StreamHandler",
            "formatter": "verbose" if not DEBUG else "simple",
        },
        "error_file": {
            "level": "ERROR",
            "class": "logging.FileHandler",
            "filename": LOGS_DIR / "foodie_error.log",
            "formatter": "verbose",
            "encoding": "utf-8",
        },
        "payments_file": {
            "level": "INFO",
            "class": "logging.FileHandler",
            "filename": LOGS_DIR / "foodie_payments.log",
            "formatter": "verbose",
            "encoding": "utf-8",
        },
    },
    "loggers": {
        "django": {
            "handlers": ["console"],
            "level": "INFO",
            "propagate": True,
        },
        "django.request": {
            "handlers": ["console", "error_file"],
            "level": "ERROR",
            "propagate": False,
        },
        "apps.payments": {
            "handlers": ["console", "payments_file", "error_file"],
            "level": "INFO",
            "propagate": False,
        },
        "apps.orders": {
            "handlers": ["console", "error_file"],
            "level": "INFO",
            "propagate": False,
        },
    },
}


def validate_production_configuration():
    """
    Startup configuration validator (Phase 3).
    Ensures that when running in production (DEBUG=False or FOODIE_STRICT_CONFIG=True),
    the application fails fast with clear actionable error messages instead of
    encountering runtime crashes or security vulnerabilities.
    """
    errors = []

    # 1. SECRET_KEY validation
    sec_key = os.getenv("SECRET_KEY", "")
    if not sec_key or sec_key == "dev-only-insecure-key-do-not-use-in-production":
        if not DEBUG:
            errors.append("SECRET_KEY is empty or using insecure default. A cryptographically secure SECRET_KEY is required in production.")

    # 2. ALLOWED_HOSTS validation
    if not DEBUG and ("*" in ALLOWED_HOSTS or not ALLOWED_HOSTS):
        errors.append("ALLOWED_HOSTS cannot be empty or contain wildcard '*' when DEBUG=False.")

    # 3. Database configuration validation
    default_db = DATABASES.get("default", {})
    if not default_db.get("ENGINE"):
        errors.append("Database configuration missing: ENGINE must be configured.")
    if not default_db.get("NAME"):
        errors.append("Database configuration missing: NAME must be configured.")

    # 4. Local DB default is always 127.0.0.1 unless explicitly overridden by DB_HOST

    # 5. Fail-fast trigger
    if errors and (not DEBUG or env_bool("FOODIE_STRICT_CONFIG", False)):
        raise RuntimeError(
            "\n[FATAL CONFIGURATION ERROR - STARTUP ABORTED]\n"
            + "\n".join(f"  - {err}" for err in errors)
            + "\nFix the above configuration variables in your .env or production environment before restarting."
        )


# Run startup validation
validate_production_configuration()

# Email configuration (defaults to console backend when SMTP is not configured)
EMAIL_BACKEND = os.getenv(
    "EMAIL_BACKEND",
    "django.core.mail.backends.smtp.EmailBackend"
    if os.getenv("EMAIL_HOST")
    else "django.core.mail.backends.console.EmailBackend",
)
DEFAULT_FROM_EMAIL = os.getenv("DEFAULT_FROM_EMAIL", "noreply@foodierestaurant.com")


