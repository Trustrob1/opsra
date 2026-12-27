"""
app/dependencies.py
--------------------
Shared FastAPI dependency functions injected into every authenticated route.

All functions defined here are used via FastAPI's Depends() mechanism.
They extract and validate the authenticated user and organisation context
from the incoming JWT on every request.

Security rules applied (Technical Spec Section 9.4 and 11.1):
  - org_id is ALWAYS extracted from the verified JWT — never from request body
  - Every authenticated request checks users.is_active = true
  - Deactivated users receive 401 regardless of JWT validity
  - has_permission() checks the role permissions map for the current user
"""

from __future__ import annotations

import logging
from typing import Optional

from cachetools import TTLCache
from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.database import get_supabase

logger = logging.getLogger(__name__)
security = HTTPBearer()

# ---------------------------------------------------------------------------
# User record cache — reduces Supabase users table queries under burst load.
# On login, 10+ concurrent startup requests all call get_current_org and all
# query the users table simultaneously. This saturates Supabase's connection
# pool and causes transient empty results → 401 → sign-out loop.
#
# TTL of 30 seconds: user record changes (role, is_active) propagate within
# 30s — acceptable for a CRM where role changes are infrequent admin actions.
# maxsize=500: supports 500 concurrent active sessions before eviction.
# ---------------------------------------------------------------------------
_user_cache: TTLCache = TTLCache(maxsize=500, ttl=30)

# Per-user async locks — prevents cache stampede on cold cache (first login).
# Without this, all concurrent startup requests miss the empty cache simultaneously
# and all query Supabase at once, saturating the connection pool.
# With this, only ONE request per user_id queries the DB; all others wait
# and then read from cache when the lock is released.
#
# FIX (session 73+): _user_locks is populated via dict.setdefault(), which is
# atomic under CPython's GIL. The previous pattern used a check-then-set:
#
#   if current_user.id not in _user_locks:           # ← two coroutines can
#       _user_locks[current_user.id] = Lock()        #   both pass this check
#
# Under asyncio, two coroutines can both evaluate the `not in` check as True
# before either writes to the dict, causing each to create a separate Lock
# object. The second write silently overwrites the first. Coroutines that
# already acquired the first lock now hold a lock that nothing else is waiting
# on — the stampede protection is completely bypassed.
#
# setdefault() is a single atomic dict operation: it inserts only if the key
# is absent, and always returns the value now in the dict. All coroutines for
# the same user_id are guaranteed to get the same Lock object.
#
# Lock entries are intentionally NOT removed after use. Removal introduced a
# second race: a coroutine could acquire a lock, populate the cache, exit the
# async with block, and call pop() — but between the exit and the pop, a new
# coroutine could call setdefault() and get a brand-new lock, bypassing the
# cache entirely. Retaining lock objects is safe: with maxsize=500 in
# _user_cache, at most 500 active users exist at any time, each lock is ~200
# bytes, total overhead ≤ 100KB. Dict entries for inactive users are harmless.
# ---------------------------------------------------------------------------
_user_locks: dict = {}

# DB-INDEX-1: remember a successful JWT check for a short time. Every API call used to make a blocking round trip to
# Supabase Auth (get_user) before doing any real work, which cost ~150-400 ms per request and stalled the worker's
# event loop. Only SUCCESSFUL checks are kept, keyed by a hash of the token (the token itself is never stored).
# A token that expires or is revoked can therefore still work for up to AUTH_TOKEN_CACHE_SECONDS (default 30,
# the same window as _user_cache above). Switch off without a deploy: env AUTH_TOKEN_CACHE_SECONDS=0.
import hashlib as _hashlib
import os as _os

try:
    _TOKEN_TTL = max(0, int(_os.environ.get("AUTH_TOKEN_CACHE_SECONDS", "30")))
except ValueError:
    _TOKEN_TTL = 30
_token_cache: TTLCache = TTLCache(maxsize=500, ttl=max(_TOKEN_TTL, 1))


# ---------------------------------------------------------------------------
# get_current_user — verify JWT with Supabase Auth
# ---------------------------------------------------------------------------

async def get_current_user(
    token: HTTPAuthorizationCredentials = Depends(security),
    supabase=Depends(get_supabase),
) -> object:
    """
    Verify the Bearer JWT with Supabase Auth.
    Retries once on network/SSL timeout before raising 401.
    """
    token_key = _hashlib.sha256((token.credentials or "").encode()).hexdigest() if _TOKEN_TTL else None
    if token_key:
        hit = _token_cache.get(token_key)
        if hit is not None:
            return hit

    last_exc = None
    for attempt in range(2):
        try:
            auth_response = supabase.auth.get_user(token.credentials)
            if not auth_response or not auth_response.user:
                raise ValueError("No user returned from Supabase Auth.")
            if token_key:
                _token_cache[token_key] = auth_response.user
            return auth_response.user
        except Exception as exc:
            last_exc = exc
            logger.warning("JWT verification failed (attempt %d/2): %s", attempt + 1, exc)
            if attempt == 0:
                # Brief pause before retry — gives the SSL connection time to recover
                import asyncio
                await asyncio.sleep(0.5)

    raise HTTPException(
        status_code=401,
        detail={
            "success": False,
            "data": None,
            "error": {
                "code": "UNAUTHORIZED",
                "message": "Invalid or expired authentication token.",
                "field": None,
            },
        },
    )


# ---------------------------------------------------------------------------
# get_current_org — fetch user record + org context from database
# ---------------------------------------------------------------------------

# STOCK-4: the Inventory Manager sees only Inventory. Every other staff API answers 403 for that role.
INVENTORY_ONLY_PREFIXES = (
    "/api/v1/inventory", "/api/v1/auth", "/api/v1/notifications", "/api/v1/platform/status",
    "/api/v1/hr",        # MENU-1: My work (clock in, shifts, time off) - they are staff too
)


def inventory_only_blocked(db_user: Optional[dict], path: Optional[str]) -> bool:
    """True when an Inventory Manager calls an API outside Inventory (plus sign-in, notifications, the app shell)."""
    role = (db_user or {}).get("roles") or {}
    if role.get("template") != "inventory_manager" or not path:
        return False
    return not any(path == p or path.startswith(p + "/") or path.startswith(p + "?") for p in INVENTORY_ONLY_PREFIXES)


async def get_current_org(
    request: Request = None,
    current_user=Depends(get_current_user),
    supabase=Depends(get_supabase),
) -> dict:
    """See _load_current_org. STOCK-4: also keeps the Inventory Manager inside Inventory."""
    db_user = await _load_current_org(current_user=current_user, supabase=supabase)
    path = getattr(getattr(request, "url", None), "path", None) if request is not None else None
    if inventory_only_blocked(db_user, path):
        raise HTTPException(
            status_code=403,
            detail={"success": False, "data": None,
                    "error": {"code": "FORBIDDEN", "message": "Your role can only use Inventory.", "field": None}},
        )
    # MENU-1: in a hotel, a screen that is not part of this person's job is refused here too, not just hidden
    from app.services import hotel_access
    if hotel_access.blocked(supabase, db_user, path, getattr(request, "method", "GET") if request is not None else "GET"):
        raise HTTPException(
            status_code=403,
            detail={"success": False, "data": None,
                    "error": {"code": "FORBIDDEN", "message": "This is not part of your job here.", "field": None}},
        )
    # HOTEL-SIGNUP-1: a hotel waiting for Opsra approval can set up, not record daily work
    if request is not None:
        from app.services import hotel_approval_service as approval
        if approval.blocked(supabase, db_user.get("org_id"), path, getattr(request, "method", "GET")):
            raise HTTPException(
                status_code=403,
                detail={"success": False, "data": None,
                        "error": {"code": approval.PENDING_CODE, "message": approval.PENDING_MESSAGE, "field": None}},
            )
    # BRANCHES-3a: staff limited to some branches are refused anything belonging to another
    if request is not None:
        from app.services import branch_access
        db_user = await branch_access.check(supabase, db_user, request)
        if db_user is None:
            raise HTTPException(
                status_code=403,
                detail={"success": False, "data": None,
                        "error": {"code": "FORBIDDEN", "message": "This belongs to a branch you do not work at.", "field": None}},
            )
    return db_user


async def _load_current_org(current_user, supabase) -> dict:
    """
    Fetch the authenticated user's full record from the users table,
    including their role and permissions.

    Returns a dict with:
        id, org_id, email, full_name, is_active, roles (with permissions)

    Raises HTTP 401 if:
        - The user record does not exist in our users table
        - users.is_active = false (deactivated — Section 11.1)

    The org_id in the returned dict is the authoritative org_id for the
    request — every route uses this value for DB scoping, never
    anything from the request body.

    Uses double-checked locking to prevent cache stampede on first login:
    - First cache check (no lock) handles the common case cheaply
    - Per-user asyncio.Lock ensures only ONE request queries the DB
    - Second cache check inside the lock means waiting requests read
      from cache once the first request populates it, never hitting DB

    Lock creation uses dict.setdefault() — a single atomic operation under
    CPython's GIL — to guarantee all concurrent coroutines for the same
    user_id share exactly one Lock object. See _user_locks comment above.
    """
    import asyncio

    # First cache check — no lock needed, handles all non-cold-cache cases
    cached = _user_cache.get(current_user.id)
    if cached:
        return cached

    # Atomically get-or-create the per-user lock.
    # setdefault() is a single dict operation — safe under CPython's GIL.
    # All concurrent coroutines for this user_id receive the same Lock object.
    lock = _user_locks.setdefault(current_user.id, asyncio.Lock())

    async with lock:
        # Second cache check inside the lock — the request that got here
        # first may have already fetched and cached the result while
        # the current request was waiting to acquire the lock
        cached = _user_cache.get(current_user.id)
        if cached:
            return cached

        # Only ONE request per user_id reaches here at a time
        db_user = None
        last_exc = None

        for attempt in range(3):
            try:
                result = (
                    supabase.table("users")
                    .select("id, org_id, email, full_name, is_active, whatsapp_number, notification_prefs, team, roles(*)")
                    .eq("id", current_user.id)
                    .execute()
                )
                rows = result.data or []
                if rows:
                    db_user = rows[0]
                    _user_cache[current_user.id] = db_user  # cache for 30s
                    break
                logger.warning(
                    "User record returned 0 rows for %s (attempt %d/3) — retrying",
                    getattr(current_user, "id", "?"),
                    attempt + 1,
                )
                if attempt < 2:
                    await asyncio.sleep(2.0 * (attempt + 1))
            except Exception as exc:
                last_exc = exc
                logger.warning(
                    "User fetch exception for %s (attempt %d/3): %s",
                    getattr(current_user, "id", "?"),
                    attempt + 1,
                    exc,
                )
                if attempt < 2:
                    await asyncio.sleep(2.0 * (attempt + 1))

    # NOTE: lock is intentionally NOT removed from _user_locks here.
    # Removing it outside the async with block introduces a race condition
    # where a new coroutine can call setdefault() between the lock exit and
    # the pop(), receiving a fresh lock that bypasses the populated cache.
    # See _user_locks comment at the top of this file for full explanation.

    if db_user is None:
        logger.error(
            "Failed to fetch user record for %s after 3 attempts. Last exception: %s",
            getattr(current_user, "id", "?"),
            last_exc,
        )
        raise HTTPException(
            status_code=401,
            detail={
                "success": False,
                "data": None,
                "error": {
                    "code": "UNAUTHORIZED",
                    "message": "User account not found.",
                    "field": None,
                },
            },
        )

    # Deactivated user check — Technical Spec Section 11.1
    # Must be enforced on every authenticated request regardless of valid JWT
    if not db_user.get("is_active"):
        logger.warning("Deactivated user attempted access: %s", db_user.get("id"))
        raise HTTPException(
            status_code=401,
            detail={
                "success": False,
                "data": None,
                "error": {
                    "code": "UNAUTHORIZED",
                    "message": "This account has been deactivated. Contact your administrator.",
                    "field": None,
                },
            },
        )

    return db_user


# ---------------------------------------------------------------------------
# require_admin — restrict route to Owner/Admin roles only
# ---------------------------------------------------------------------------

async def require_admin(
    current_org: dict = Depends(get_current_org),
) -> dict:
    """
    Dependency for Admin-only routes (Technical Spec Section 5 auth column).

    Checks that the user's role template is 'owner' or the user has the
    'is_admin' permission in their role's permissions map.

    Raises HTTP 403 if the user is not an admin.
    Returns the full user dict (same as get_current_org) on success.
    """
    role = current_org.get("roles") or {}
    permissions = role.get("permissions") or {}
    template = role.get("template", "")

    is_admin = template in ("owner",) or permissions.get("is_admin") is True

    if not is_admin:
        raise HTTPException(
            status_code=403,
            detail={
                "success": False,
                "data": None,
                "error": {
                    "code": "FORBIDDEN",
                    "message": "This action requires administrator access.",
                    "field": None,
                },
            },
        )

    return current_org


# ---------------------------------------------------------------------------
# require_permission — factory for permission-checked dependencies
# ---------------------------------------------------------------------------

def require_permission(permission_key: str):
    """
    Returns a FastAPI dependency that checks a specific permission key.

    Usage in a route:
        @router.post("/leads/{id}/convert")
        async def convert_lead(
            org = Depends(require_permission("convert_leads"))
        ):
            ...

    Raises HTTP 403 if the user's role does not grant the permission.
    """
    async def _check(current_org: dict = Depends(get_current_org)) -> dict:
        if not has_permission(current_org, permission_key):
            raise HTTPException(
                status_code=403,
                detail={
                    "success": False,
                    "data": None,
                    "error": {
                        "code": "FORBIDDEN",
                        "message": f"You do not have permission to perform this action ({permission_key}).",
                        "field": None,
                    },
                },
            )
        return current_org

    return _check


# ---------------------------------------------------------------------------
# has_permission — pure helper (no FastAPI dependency, safe to call directly)
# ---------------------------------------------------------------------------

def get_user_department_id(user: dict) -> Optional[str]:
    """
    REPORTS-DEPT-1 Phase 2: returns the department_id attached to the
    user's role, or None if unset (owner/ops_manager with no department
    assigned — full-access roles) or if roles are not yet loaded.
    Callers should treat None as "not department-scoped" — i.e. either a
    global role, or one that predates this feature and hasn't been
    assigned a department yet.
    """
    try:
        role = user.get("roles") or {}
        return role.get("department_id")
    except Exception:
        return None


def has_permission(user: dict, permission_key: str) -> bool:
    """
    Check whether `user` has `permission_key` set to True in their role.

    Also checks user_permission_overrides logic:
      - The role's permissions map is checked first
      - Individual overrides (granted=True/False) take precedence

    Currently implements role-level check only. Override table check is
    added in Phase 2A when user_permission_overrides table is queried.

    Args:
        user:           The dict returned by get_current_org().
        permission_key: The permission key to check, e.g. 'view_leads'.

    Returns:
        True if the permission is explicitly granted, False otherwise.
        Defaults to False for any missing or null permission.
    """
    try:
        role = user.get("roles") or {}
        permissions = role.get("permissions") or {}
        return permissions.get(permission_key) is True
    except Exception:
        return False