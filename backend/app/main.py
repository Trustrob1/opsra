"""
app/main.py
FastAPI application entry point.
Registers all routers — Phase 1 (auth, admin, webhooks) + Phase 2A (leads)
  + Phase 3A (customers, whatsapp) + Phase 4A (tickets)
  + Phase 5A (subscriptions) + Phase 6A (ops intel) + Phase 7A (tasks)
  + M01-10b (assistant / Aria)
  + ORG-ONBOARDING-A (superadmin, onboarding)
  + PROJECT-PLANNER-1 (project planner — v2, file-based v1 superseded).

9E-A additions:
  - Sentry SDK initialised before app creation (traces_sample_rate=0.2)
  - /health performs real Supabase ping, returns version 49.0
  - SIGTERM graceful shutdown handler via lifespan (10 s drain window)
  - Logging set to INFO at startup; no PII in any log statements
"""
from __future__ import annotations

import logging
import signal
import asyncio
from contextlib import asynccontextmanager

import sentry_sdk
from fastapi import Depends, FastAPI
from app.services.platform_guard import platform_only  # ACCOUNT-PLANS AP-8
from app.services.product_mode import crm_only  # WA-AUTO-1: CRM routers are closed to WhatsApp-only businesses
from app.services import plan_gate_service as _plan_gate  # PLANS-2: the plan decides Reports, Performance Hub, Business Activities
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request

from app.config import settings

# ---------------------------------------------------------------------------
# Logging — INFO level, no PII.  Configured before anything else so all
# subsequent imports that call getLogger() pick up the right level.
# ---------------------------------------------------------------------------
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s — %(message)s",
)
logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Sentry — 9E-A Observability.
# SENTRY_DSN = "" is safe (Sentry becomes a no-op in local dev).
# init() must happen before app = FastAPI() so the SDK wraps the ASGI stack.
# ---------------------------------------------------------------------------
sentry_sdk.init(
    dsn=settings.SENTRY_DSN,
    environment=settings.ENVIRONMENT,
    traces_sample_rate=0.2,
    # send_default_pii=False is the SDK default — never send PII to Sentry.
)

# ---------------------------------------------------------------------------
# SIGTERM graceful shutdown.
# Uvicorn forwards SIGTERM to the process on Render shutdown.
# We log receipt here; the actual drain window (10 s) is set in the lifespan
# shutdown hook below AND should be configured in Render as graceful timeout.
# ---------------------------------------------------------------------------
def _sigterm_handler(signum, frame) -> None:
    logger.info("SIGTERM received — initiating graceful shutdown")

signal.signal(signal.SIGTERM, _sigterm_handler)


# ---------------------------------------------------------------------------
# Lifespan — startup + shutdown hooks.
# ---------------------------------------------------------------------------
@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("Opsra API v49.0 starting up (env=%s)", settings.ENVIRONMENT)

    # F6: Production startup guards — fail fast if critical env vars are missing.
    # These assertions fire before the app accepts any traffic.
    if settings.ENVIRONMENT == "production":
        assert settings.SENTRY_DSN, (
            "SENTRY_DSN must be set in production. "
            "Add it to Render env vars before deploying."
        )
        assert not settings.FRONTEND_URL.startswith("http://localhost"), (
            "FRONTEND_URL must not be localhost in production. "
            "Set it to your deployed frontend URL in Render env vars."
        )
        assert "*" not in _origins, (
            "CORS wildcard (*) is not permitted in production. "
            "Set FRONTEND_URL and ALLOWED_ORIGINS to explicit URLs."
        )

    yield
    # Give in-flight requests up to 10 s to complete before the process exits.
    # Uvicorn's --timeout-graceful-shutdown should also be set to 10 in Render.
    logger.info("Shutdown initiated — draining in-flight requests (10 s window)")
    await asyncio.sleep(10)
    logger.info("Drain complete — shutting down")


# ---------------------------------------------------------------------------
# FastAPI application
# ---------------------------------------------------------------------------
app = FastAPI(
    title="Opsra API",
    version="49.0",
    docs_url="/docs" if settings.ENVIRONMENT != "production" else None,
    redoc_url=None,
    lifespan=lifespan,
)

# CORS — Section 11.6: only the deployed frontend URL, never *
_origins = [settings.FRONTEND_URL]
if settings.ALLOWED_ORIGINS:
    for origin in settings.ALLOWED_ORIGINS.split(","):
        origin = origin.strip()
        if origin and origin not in _origins:
            _origins.append(origin)

app.add_middleware(
    CORSMiddleware,
    allow_origins=_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Request-ID", "X-Superadmin-Secret"],
    max_age=600,
)

# ---------------------------------------------------------------------------
# Security headers — 9E-H / H4
# Applied to every response. CSP allows Supabase realtime (wss://), Sentry,
# and Google Fonts used by the frontend. 'unsafe-inline' in style-src is
# required because the React app uses inline style={{ }} props throughout.
# ---------------------------------------------------------------------------
_CSP = (
    "default-src 'self'; "
    "script-src 'self'; "
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
    "font-src 'self' https://fonts.gstatic.com; "
    "img-src 'self' data: https://*.supabase.co; "
    "connect-src 'self' https://*.supabase.co https://*.sentry.io wss://*.supabase.co; "
    "frame-ancestors 'none'; "
    "base-uri 'self'; "
    "form-action 'self';"
)


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        response = await call_next(request)
        if "Content-Security-Policy" not in response.headers:
            response.headers["Content-Security-Policy"] = _CSP
        response.headers["X-Frame-Options"]            = "DENY"
        response.headers["X-Content-Type-Options"]     = "nosniff"
        response.headers["Referrer-Policy"]            = "strict-origin-when-cross-origin"
        response.headers["Permissions-Policy"]         = "camera=(), microphone=(), geolocation=()"
        return response


app.add_middleware(SecurityHeadersMiddleware)



# ---------------------------------------------------------------------------
# Router registration
# ---------------------------------------------------------------------------
from app.routers import auth as auth_router
from app.routers import admin as admin_router
from app.routers import webhooks as webhooks_router
from app.routers import leads as leads_router
from app.routers import customers as customers_router
from app.routers import whatsapp as whatsapp_router
from app.routers import tickets as tickets_router
from app.routers import subscriptions as subscriptions_router
from app.routers import ops as ops_router
from app.routers import tasks as tasks_router
from app.routers import notifications as notifications_router
from app.routers import commissions as commissions_router
from app.routers import realtor as realtor_router   # REALTOR-LINE-1
from app.routers import assistant as assistant_router
from app.routers import superadmin as superadmin_router
from app.routers import onboarding as onboarding_router
from app.routers import wa_onboarding as wa_onboarding_router   # WA-AUTO-3
from app.routers import wa_signup as wa_signup_router   # WA-AUTO-5
from app.routers import chat_signup as chat_signup_router   # WEB-ONLY-1a
from app.routers import hotel_signup as hotel_signup_router   # HOTEL-SIGNUP-1
from app.routers import knowledge as knowledge_router             # WA-AUTO-4a
from app.routers import shopify as shopify_router
from app.routers import growth_analytics as growth_analytics_router
from app.routers import growth_config as growth_config_router
from app.routers import growth_insights as growth_insights_router
from app.routers import commerce as commerce_router
from app.routers import public_catalog as public_catalog_router
from app.routers import catalog as catalog_router
from app.routers import superadmin_health as superadmin_health_router
from app.routers import superadmin_credits as superadmin_credits_router  # CREDITS-1
from app.routers import superadmin_pricing as superadmin_pricing_router  # ACCOUNT-PLANS AP-8
from app.routers import superadmin_plans as superadmin_plans_router  # ACCOUNT-PLANS AP-1
from app.routers import public_webchat as public_webchat_router  # WEBCHAT-1
from app.routers import public_assessment as public_assessment_router  # ASSESS-1
from app.routers import booking as booking_router  # BOOKING-1
from app.routers import billing_pay_link as billing_pay_link_router  # BILL-4
from app.routers import invoices as invoices_router  # INV-1
from app.routers import expenses as expenses_router  # ACCOUNTS-1
from app.routers import accounts as accounts_router  # ACCOUNTS-2
from app.routers import accounts_reports as accounts_reports_router  # REPORTS-4a
from app.routers import hr as hr_router  # HR-1
from app.routers import hr_time as hr_time_router  # HR-2
from app.routers import hr_attendance as hr_attendance_router  # HR-3
from app.routers import hr_advances as hr_advances_router  # HR-4
from app.routers import hospitality_comp as hospitality_comp_router  # REPORTS-4a
from app.routers import inventory as inventory_router  # STOCK-1
from app.routers import hospitality as hospitality_router  # HOSP-1
from app.routers import public_hotel as public_hotel_router  # HOSP-3
from app.routers import laundry as laundry_router  # LAUNDRY-1
from app.routers import public_laundry as public_laundry_router  # LAUNDRY-2 - the laundry booking page
from app.routers import hospitality_reservations as hospitality_reservations_router  # HOSP-2a
from app.routers import hospitality_short_stay as hospitality_short_stay_router  # SHORT-STAY-1
from app.routers import hospitality_folio as hospitality_folio_router  # HOSP-2b
from app.routers import hospitality_long_stay as hospitality_long_stay_router  # LONG-STAY-1
from app.routers import hospitality_caution as hospitality_caution_router  # CAUTION-1
from app.routers import hospitality_my_day as hospitality_my_day_router  # MY-DAY-1
from app.routers import hospitality_booking_flow as hospitality_booking_flow_router  # BOOKING-FLOW-1
from app.routers import hospitality_housekeeping as hospitality_housekeeping_router  # HOSP-4a
from app.routers import hospitality_restaurant as hospitality_restaurant_router  # HOSP-6a
from app.routers import hotel_setup_plan as hotel_setup_plan_router  # HOTEL-SETUP-PLAN-1
from app.routers import hotel_opening as hotel_opening_router  # HOTEL-OPENING-1
from app.routers import hotel_checks as hotel_checks_router  # HOTEL-CHECKS-1
from app.routers import hospitality_add_item as hospitality_add_item_router  # ADD-ITEM-1
from app.routers import hospitality_store as hospitality_store_router  # STOREREQ-1
from app.routers import hospitality_branches as hospitality_branches_router  # BRANCHES-3a
from app.routers import staff_pin as staff_pin_router  # PIN-1
from app.routers import hospitality_orders as hospitality_orders_router  # HOSP-6b
from app.routers import hospitality_guest_services as hospitality_guest_services_router  # HOSP-9b
from app.routers import hospitality_guest_calls as hospitality_guest_calls_router  # HOSP-9c
from app.routers import hospitality_activity as hospitality_activity_router  # HOSP-9d
from app.routers import public_invoices as public_invoices_router  # INV-3 - the customer's /i/{token} page
from app.routers import public_statement as public_statement_router  # LEDGER-2 - the guest's /st/{token} statement
from app.routers import webchat as webchat_router  # WEBCHAT-1
from app.routers import credits as credits_router  # CREDITS-2
from app.routers import account_plan as account_plan_router  # ACCOUNT-PLANS AP-2
from app.routers.push_notifications import router as push_notifications_router
from app.routers import report_analytics as report_analytics_router
from app.routers import internal_issues as internal_issues_router
from app.routers import activity_logs as activity_logs_router
from app.routers import contractors as contractors_router
from app.routers import performance_logs as performance_logs_router
from app.routers import performance_hub as performance_hub_router
from app.routers import public_performance as public_performance_router
from app.routers import project_planner_router
from app.routers import business_activities_report as business_activities_report_router
from app.routers import digital_campaigns as digital_campaigns_router
from app.routers import funnels as funnels_router                  # FUNNEL-1
from app.routers import public_funnels as public_funnels_router    # FUNNEL-1A
from app.routers import funnel_tools as funnel_tools_router        # FUNNEL-1B
from app.routers import sites as sites_router                      # SITE-1A
from app.routers import public_sites as public_sites_router        # SITE-1A — GET /s/{slug}
from app.routers import public_forms as public_forms_router        # SITE-1B — /api/v1/forms/{token}
from app.routers import builder_portal as builder_portal_router    # SITE-2B — /api/v1/builder/*
from app.routers import host_portal as host_portal_router              # HOST-1 — /api/v1/builder/host/*
from app.routers import public_host as public_host_router              # HOST-2 — /api/v1/public/host/*
from app.routers import site_partners as site_partners_router        # PARTNER-1A — /api/v1/partners/* and /api/v1/partner-links/*
from app.routers import partner_portal as partner_portal_router          # PARTNER-1B — /api/v1/partner-portal/*
from app.routers import site_giveaways as site_giveaways_router          # GIVEAWAY-1 — /api/v1/giveaways/*
from app.routers import site_addons as site_addons_router                # SITE-ADDONS A0-1 — /api/v1/site-addons/*, /api/v1/sites/{id}/addons
from app.routers import public_site_pay as public_site_pay_router        # SITE-ADDONS A0-2 — GET /site-pay/{token}
from app.routers import public_site_capture as public_site_capture_router  # SITE-ADDONS A1-1 — site form + tracked links
from app.routers import site_capture as site_capture_router  # SITE-ADDONS A1-1 — staff capture routes
from app.routers import public_site_options as public_site_options_router  # SITE-OPTIONS — GET /o/{token}
from app.routers import site_options as site_options_router  # SITE-OPTIONS — builder + staff option-set routes
from app.routers import public_site_versions as public_site_versions_router  # SITE-OPTIONS OPT-3 — GET /v/{token}
from app.routers import site_version_shares as site_version_shares_router  # SITE-OPTIONS OPT-3 — builder + staff version links

app.include_router(auth_router.router,          prefix="/api/v1",               tags=["auth"])
app.include_router(staff_pin_router.router,     prefix="/api/v1",               tags=["staff_pin"])   # PIN-1
app.include_router(admin_router.router,         prefix="/api/v1/admin",         tags=["admin"])
app.include_router(webhooks_router.router,      prefix="/webhooks",             tags=["webhooks"])
app.include_router(leads_router.router, dependencies=[Depends(crm_only)],         prefix="/api/v1/leads",         tags=["leads"])
app.include_router(customers_router.router, dependencies=[Depends(crm_only)],     prefix="/api/v1/customers",     tags=["customers"])
app.include_router(whatsapp_router.router,      prefix="/api/v1",               tags=["whatsapp"])
app.include_router(tickets_router.router, dependencies=[Depends(crm_only)],       prefix="/api/v1",               tags=["tickets"])
app.include_router(subscriptions_router.router, dependencies=[Depends(crm_only)], prefix="/api/v1/subscriptions", tags=["subscriptions"])
app.include_router(ops_router.router, dependencies=[Depends(crm_only)],           prefix="/api/v1",               tags=["ops"])
app.include_router(tasks_router.router, dependencies=[Depends(crm_only)],         prefix="/api/v1",               tags=["tasks"])
app.include_router(notifications_router.router, prefix="/api/v1",               tags=["notifications"])
app.include_router(commissions_router.router, dependencies=[Depends(crm_only)],   prefix="/api/v1",               tags=["commissions"])
app.include_router(realtor_router.router,      dependencies=[Depends(crm_only)],   prefix="/api/v1",               tags=["realtor"])
app.include_router(assistant_router.router, dependencies=[Depends(crm_only)],     prefix="/api/v1",               tags=["assistant"])
app.include_router(superadmin_router.router,    prefix="/api/v1",               tags=["superadmin"])
app.include_router(onboarding_router.router,    prefix="/api/v1",               tags=["onboarding"])
app.include_router(wa_onboarding_router.router, prefix="/api/v1",               tags=["wa-onboarding"])   # WA-AUTO-3
app.include_router(wa_signup_router.router,      prefix="/api/v1",               tags=["wa-signup"])       # WA-AUTO-5 (public + superadmin)
app.include_router(chat_signup_router.router,    prefix="/api/v1",               tags=["chat-signup"])     # WEB-ONLY-1a (public + superadmin)
app.include_router(hotel_signup_router.router,   prefix="/api/v1",               tags=["hotel-signup"])    # HOTEL-SIGNUP-1
app.include_router(knowledge_router.router,      prefix="/api/v1",               tags=["knowledge"])       # WA-AUTO-4a
app.include_router(shopify_router.router,       prefix="/api/v1/admin",         tags=["shopify"])
app.include_router(growth_analytics_router.router, dependencies=[Depends(crm_only)], prefix="/api/v1",           tags=["growth_analytics"])
app.include_router(growth_config_router.router, dependencies=[Depends(crm_only)], prefix="/api/v1",              tags=["growth_config"])
app.include_router(growth_insights_router.router, dependencies=[Depends(crm_only)],                              tags=["growth_insights"])
app.include_router(commerce_router.router,      prefix="/api/v1/commerce",      tags=["commerce"])
app.include_router(public_catalog_router.router, prefix="/api/v1",              tags=["public_catalog"])
app.include_router(public_catalog_router.router, prefix="",                     tags=["public_catalog_og"])
app.include_router(catalog_router.router,        prefix="/api/v1/catalog",      tags=["catalog"])
app.include_router(superadmin_health_router.router, prefix="/api/v1",           tags=["superadmin_health"])
app.include_router(push_notifications_router)
app.include_router(report_analytics_router.router, dependencies=[Depends(crm_only), Depends(_plan_gate.require("reports"))], prefix="/api/v1", tags=["reports"])
app.include_router(internal_issues_router.router, dependencies=[Depends(crm_only)],  prefix="/api/v1", tags=["internal-issues"])
app.include_router(activity_logs_router.router, dependencies=[Depends(crm_only)],    prefix="/api/v1", tags=["activity-logs"])
app.include_router(contractors_router.router, dependencies=[Depends(crm_only)],          prefix="/api/v1", tags=["contractors"])
app.include_router(performance_logs_router.router, dependencies=[Depends(crm_only)],     prefix="/api/v1", tags=["performance-logs"])
app.include_router(performance_hub_router.router, dependencies=[Depends(crm_only), Depends(_plan_gate.require("performance_hub"))], prefix="/api/v1", tags=["performance-hub"])
app.include_router(public_performance_router.router,   prefix="/api/v1", tags=["public-performance"])
app.include_router(project_planner_router.router, dependencies=[Depends(crm_only)],      prefix="/api/v1/project-planner", tags=["project-planner"])
app.include_router(business_activities_report_router.router, dependencies=[Depends(crm_only), Depends(_plan_gate.require("business_activities"))], prefix="/api/v1", tags=["business-activities-report"])
app.include_router(digital_campaigns_router.router, dependencies=[Depends(crm_only)], prefix="/api/v1", tags=["digital-campaigns"])
app.include_router(funnels_router.router, dependencies=[Depends(crm_only)],        prefix="/api/v1", tags=["funnels"])          # FUNNEL-1
app.include_router(public_funnels_router.router, prefix="",        tags=["public_funnels"])   # FUNNEL-1A — GET /f/{token}
app.include_router(funnel_tools_router.router, dependencies=[Depends(crm_only)],   prefix="/api/v1", tags=["funnel_tools"])     # FUNNEL-1B
app.include_router(sites_router.router,          prefix="/api/v1", dependencies=[Depends(platform_only)], tags=["sites"])             # SITE-1A
app.include_router(public_sites_router.router,   prefix="",        tags=["public_sites"])      # SITE-1A — GET /s/{slug}
app.include_router(public_forms_router.router,   prefix="/api/v1", tags=["public_forms"])      # SITE-1B — /forms/{token}
app.include_router(builder_portal_router.router, prefix="/api/v1/builder", tags=["builder_portal"])  # SITE-2B
app.include_router(host_portal_router.router,   prefix="/api/v1/builder", tags=["host_portal"])     # HOST-1
app.include_router(public_host_router.router,   prefix="/api/v1",         tags=["public_host"])     # HOST-2
app.include_router(site_partners_router.public_router, prefix="/api/v1", tags=["partner_links"])   # PARTNER-1A — public
app.include_router(site_partners_router.router, prefix="/api/v1/partners", dependencies=[Depends(platform_only)], tags=["partners"])         # PARTNER-1A — staff
app.include_router(partner_portal_router.router, prefix="/api/v1/partner-portal", tags=["partner_portal"])   # PARTNER-1B
app.include_router(site_giveaways_router.public_router, prefix="/api/v1", tags=["giveaways"])   # GIVEAWAY-1 — public
app.include_router(site_giveaways_router.router, prefix="/api/v1/giveaways", dependencies=[Depends(platform_only)], tags=["giveaways"])   # GIVEAWAY-1 — staff
app.include_router(site_addons_router.router,    prefix="/api/v1",           dependencies=[Depends(platform_only)], tags=["site_addons"])  # SITE-ADDONS A0-1 — staff
app.include_router(public_site_pay_router.router, prefix="",                  tags=["public_site_pay"])  # SITE-ADDONS A0-2 — client pay page
app.include_router(public_site_capture_router.router, prefix="",              tags=["public_site_capture"])  # SITE-ADDONS A1-1 — form + /sl/ links
app.include_router(site_capture_router.router,        prefix="/api/v1",           dependencies=[Depends(platform_only)], tags=["site_capture"])  # SITE-ADDONS A1-1 — staff capture routes
app.include_router(public_site_options_router.router, prefix="",                  tags=["public_site_options"])  # SITE-OPTIONS — client's choose page
app.include_router(site_options_router.builder_router, prefix="/api/v1",          tags=["site_options_builder"])  # SITE-OPTIONS — /api/v1/builder/option-sets
app.include_router(site_options_router.staff_router,   prefix="/api/v1",          dependencies=[Depends(platform_only)], tags=["site_options"])  # SITE-OPTIONS — /api/v1/site-option-sets
app.include_router(public_site_versions_router.router, prefix="",                  tags=["public_site_versions"])  # SITE-OPTIONS OPT-3 — client's version page
app.include_router(site_version_shares_router.builder_router, prefix="/api/v1",    tags=["site_versions_builder"])  # SITE-OPTIONS OPT-3 — /api/v1/builder/version-shares
app.include_router(site_version_shares_router.staff_router,   prefix="/api/v1",    dependencies=[Depends(platform_only)], tags=["site_versions"])  # SITE-OPTIONS OPT-3 — /api/v1/site-version-shares
app.include_router(superadmin_credits_router.router,          prefix="/api/v1",    tags=["superadmin_credits"])  # CREDITS-1 — /api/v1/superadmin/credits/*
app.include_router(superadmin_pricing_router.router,          prefix="/api/v1",    tags=["superadmin_pricing"])  # ACCOUNT-PLANS AP-8 — /api/v1/superadmin/pricing/*
app.include_router(superadmin_plans_router.router,            prefix="/api/v1",    tags=["superadmin_plans"])  # ACCOUNT-PLANS AP-1 — /api/v1/superadmin/plans/*
app.include_router(public_webchat_router.router,              prefix="/api/v1",    tags=["public_webchat"])  # WEBCHAT-1 — /api/v1/public/webchat/{key}/*
app.include_router(public_assessment_router.router,           prefix="/api/v1",    tags=["public_assessment"])  # ASSESS-1 — /api/v1/public/assessment/{key}
app.include_router(booking_router.router,              prefix="/api/v1",    tags=["booking_public"])  # BOOKING-1 — public /public/booking/link/*
app.include_router(booking_router.staff, dependencies=[Depends(crm_only)], prefix="/api/v1", tags=["booking"])  # BOOKING-1 — staff /booking/*
app.include_router(webchat_router.router,                     prefix="/api/v1",    tags=["webchat"])  # WEBCHAT-1 — settings + rep reply
app.include_router(credits_router.router,                     prefix="/api/v1",    tags=["credits"])  # CREDITS-2 — /api/v1/credits/*
app.include_router(account_plan_router.router,                prefix="/api/v1",    tags=["account_plan"])  # ACCOUNT-PLANS AP-2 — /api/v1/billing/plan/*
app.include_router(billing_pay_link_router.router,           prefix="/api/v1",    tags=["billing_pay_link"])  # BILL-4 — public /public/billing/pay/* + staff /billing/pay-link
app.include_router(inventory_router.router,                   prefix="/api/v1",    tags=["inventory"])  # STOCK-1 - stock per location; all product modes, plan feature inventory
app.include_router(expenses_router.router,                    prefix="/api/v1",    tags=["expenses"])  # ACCOUNTS-1 - expenses; all product modes, no plan gate yet
app.include_router(accounts_router.router,                    prefix="/api/v1",    tags=["accounts"])  # ACCOUNTS-2 - petty cash, deposits, supplier bills
app.include_router(accounts_reports_router.router,            prefix="/api/v1",    tags=["accounts"])  # REPORTS-4a - End of day, Sales, Money, Customers
app.include_router(hr_router.router,                          prefix="/api/v1",    tags=["hr"])  # HR-1 - departments and staff records; all product modes
app.include_router(hr_time_router.router,                          prefix="/api/v1",    tags=["hr"])  # HR-2 - roster, time off, requests
app.include_router(hr_attendance_router.router,                prefix="/api/v1",    tags=["hr"])  # HR-3 - clock in, attendance, handover
app.include_router(hr_advances_router.router,                  prefix="/api/v1",    tags=["hr"])  # HR-4 - salary advances
app.include_router(hospitality_comp_router.router,            prefix="/api/v1",    tags=["hospitality"])  # REPORTS-4a - complimentary food, drinks and rooms
app.include_router(invoices_router.router,                    prefix="/api/v1",    tags=["invoices"])  # INV-1 — quotes/invoices; all product modes (no crm_only), plan feature invoices
app.include_router(hospitality_reservations_router.router,        prefix="/api/v1",    tags=["hospitality_reservations"])  # HOSP-2a - reservations, availability, calendar, check-in/out, blocks; plan feature hospitality
app.include_router(hospitality_short_stay_router.router,          prefix="/api/v1",    tags=["hospitality_short_stay"])  # SHORT-STAY-1 - rooms sold by the hour; plan feature hospitality
app.include_router(hospitality_long_stay_router.router,           prefix="/api/v1",    tags=["hospitality_long_stay"])  # LONG-STAY-1
app.include_router(hospitality_caution_router.router,             prefix="/api/v1",    tags=["hospitality_caution"])  # CAUTION-1
app.include_router(hospitality_my_day_router.router,              prefix="/api/v1",    tags=["hospitality_my_day"])  # MY-DAY-1
app.include_router(hospitality_folio_router.router,              prefix="/api/v1",    tags=["hospitality_folio"])  # HOSP-2b - the guest bill, payments (receipts), refunds, confirmation text; plan feature hospitality
app.include_router(hospitality_booking_flow_router.router,       prefix="/api/v1",    tags=["hospitality_booking_flow"])  # BOOKING-FLOW-1 - several rooms, payment, discount limit and manager approval; plan feature hospitality
app.include_router(hospitality_housekeeping_router.router,         prefix="/api/v1",    tags=["hospitality_housekeeping"])  # HOSP-4a - housekeeping board, cleaning jobs, room problem reports; plan feature hospitality
app.include_router(hospitality_restaurant_router.router,            prefix="/api/v1",    tags=["hospitality_restaurant"])  # HOSP-6a - stock items, menu and recipes, tables; plan feature hospitality
app.include_router(hotel_setup_plan_router.router,                  prefix="/api/v1",    tags=["hotel_setup_plan"])  # HOTEL-SETUP-PLAN-1
app.include_router(hotel_opening_router.router,                     prefix="/api/v1",    tags=["hotel_opening"])  # HOTEL-OPENING-1
app.include_router(hotel_checks_router.router,                      prefix="/api/v1",    tags=["hotel_checks"])  # HOTEL-CHECKS-1
app.include_router(hospitality_add_item_router.router,              prefix="/api/v1",    tags=["hospitality_add_item"])  # ADD-ITEM-1 - one Add new item screen; plan feature hospitality
app.include_router(hospitality_store_router.router,                 prefix="/api/v1",    tags=["hospitality_store"])  # STOREREQ-1 - the kitchen and bar ask the store; plan feature hospitality
app.include_router(hospitality_branches_router.router,                 prefix="/api/v1",    tags=["hospitality_branches"])  # BRANCHES-3a
app.include_router(hospitality_orders_router.router,                prefix="/api/v1",    tags=["hospitality_orders"])  # HOSP-6b - orders, kitchen tickets, pay or charge to room; plan feature hospitality
app.include_router(hospitality_guest_services_router.router,      prefix="/api/v1",    tags=["hospitality_guest_services"])  # HOSP-9b - laundry, car wash, guest requests; plan feature hospitality
app.include_router(hospitality_guest_calls_router.router,         prefix="/api/v1",    tags=["hospitality_guest_calls"])  # HOSP-9c - hotel info page, waiter and reception calls; plan feature hospitality
app.include_router(hospitality_activity_router.router,            prefix="/api/v1",    tags=["hospitality_activity"])  # HOSP-9d - tab badges, sound alerts, order history; plan feature hospitality
app.include_router(public_hotel_router.router,              prefix="/api/v1",    tags=["public_hotel"])  # HOSP-3 - public booking page, no login
app.include_router(public_hotel_router.staff,               prefix="/api/v1",    tags=["hospitality"])  # HOSP-3 - Online booking settings + waitlist; plan feature hospitality
app.include_router(hospitality_router.router,                  prefix="/api/v1",    tags=["hospitality"])  # HOSP-1 - properties, rooms, rates, settings, onboarding; plan feature hospitality
app.include_router(laundry_router.router,                     prefix="/api/v1",    tags=["laundry"])  # LAUNDRY-1 - laundry setup: services, prices, fees
app.include_router(public_laundry_router.router,             prefix="/api/v1",    tags=["public_laundry"])  # LAUNDRY-2 - no login
app.include_router(public_invoices_router.router,            prefix="/api/v1",    tags=["public_invoices"])  # INV-3 - no login; token is the key
app.include_router(public_statement_router.router, prefix="/api/v1",         tags=["public_statement"])  # LEDGER-2


# ---------------------------------------------------------------------------
# Health check — OPT-1-B: split into lightweight + deep.
# /health is what Render's own automated check polls every few seconds —
# now returns instantly from memory, no DB call, so it never adds load to
# the connection pool. /health/deep keeps the original DB-ping behaviour,
# for manual checks or external monitoring tools only.
# ---------------------------------------------------------------------------
from app.database import get_supabase, _active_clients, close_client_sessions


@app.middleware("http")
async def close_supabase_clients_middleware(request: Request, call_next):
    """
    OOM FIX (2026-07): closes every Supabase client created during this
    request. get_supabase() creates a fresh client per call by design (see
    app/database.py); without this, each one's HTTP connection was never
    closed, piling up until worker memory hit Render's OOM ceiling.
    """
    token = _active_clients.set([])
    try:
        return await call_next(request)
    finally:
        for client in _active_clients.get() or []:
            close_client_sessions(client)
        _active_clients.reset(token)


@app.get("/health", tags=["health"])
async def health_check():
    return {"status": "ok", "version": "49.0"}


@app.get("/health/deep", tags=["health"])
async def health_check_deep():
    """
    Performs a real Supabase ping. Never raises — degraded state returns
    200 with db:"error" so a monitoring tool doesn't trigger a restart
    loop on transient DB blips. Do NOT point Render's healthCheckPath at
    this route — it should keep pointing at lightweight /health.
    """
    try:
        db = get_supabase()
        db.table("organisations").select("id").limit(1).execute()
        return {"status": "ok", "db": "ok", "version": "49.0"}
    except Exception as exc:
        logger.warning("Deep health check DB ping failed: %s", exc)
        return JSONResponse(
            status_code=200,
            content={"status": "degraded", "db": "error", "version": "49.0"},
        )
