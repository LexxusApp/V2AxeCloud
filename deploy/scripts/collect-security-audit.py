#!/usr/bin/env python3
"""Collect sanitized security events from the existing VPS logs."""
import gzip
import hashlib
import ipaddress
import json
import os
import re
import subprocess
import tempfile
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path("/var/lib/axecloud-security-audit")
NOW = datetime.now(timezone.utc)
START = NOW - timedelta(days=14)
MAX_ROWS = 60_000
MAX_LOG_BYTES = 64 * 1024 * 1024
ACCESS = re.compile(r'^(\S+).*?\[([^\]]+)\] "(\S+) (\S+) [^"]*" (\d{3})')
SCAN = re.compile(r'/\.(?:env|git)(?:[/.?]|$)|/(?:wp-admin|wp-login\.php|xmlrpc\.php|phpmyadmin|pma|vendor/phpunit|actuator|containers/json)(?:[/.?]|$)', re.I)
INJECTION = re.compile(r"(?:\bunion\s+(?:all\s+)?select\b|\b(?:sleep|benchmark)\s*\(|<\s*script\b|javascript:|(?:\.\./){2,})", re.I)
PRIVATE = re.compile(r'^/api/(?:admin(?:-console)?|v1)(?:/|$)', re.I)


def ip(value):
    try:
        return str(ipaddress.ip_address(value))
    except (ValueError, TypeError):
        return None


def timestamp(value):
    return datetime.fromisoformat(value).astimezone(timezone.utc)


def event(source, action, at, identity, address=None, route=None, method=None,
          status=None, outcome="blocked", severity="medium", country=None):
    return dict(id=source + ":" + hashlib.sha256(identity.encode()).hexdigest()[:32],
                at=at.isoformat(), source=source, action=action, ip=ip(address),
                route=route, method=method, status=status, outcome=outcome,
                severity=severity, country=country)


def log_lines(pattern):
    paths = sorted(Path("/var/log").glob(pattern))
    if not paths:
        raise OSError("source logs missing")
    for path in paths:
        if not path.is_file():
            continue
        opener = gzip.open if path.suffix == ".gz" else open
        with opener(path, "rt", encoding="utf-8", errors="replace") as stream:
            size = 0
            for line in stream:
                size += len(line)
                if size > MAX_LOG_BYTES:
                    raise ValueError("log exceeds collection bound")
                yield line.rstrip("\n")


def nginx():
    for line in log_lines("nginx/access.log*"):
        match = ACCESS.search(line)
        if not match:
            continue
        address, stamp, method, target, code = match.groups()
        at = datetime.strptime(stamp, "%d/%b/%Y:%H:%M:%S %z").astimezone(timezone.utc)
        if at < START:
            continue
        status = int(code)
        decoded = urllib.parse.unquote(urllib.parse.unquote(target))[:8192]
        route = decoded.split("?", 1)[0]
        action = None
        if SCAN.search(route):
            action = "nginx.scanner"
        elif INJECTION.search(decoded):
            action = "nginx.injection_pattern"
        elif status == 429:
            action = "nginx.rate_limited"
        elif PRIVATE.match(route) and status in (401, 403):
            # Admin refusals already appear in the dedicated JSON log.
            if re.match(r"^/api/admin(?:-console)?(?:/|$)", route, re.I):
                continue
            action = "nginx.api_access_denied"
        if action:
            # Avoid exposing attack payloads or request query parameters.
            safe_route = route[:240] if action != "nginx.injection_pattern" else None
            outcome = "blocked" if status >= 400 else "response"
            yield event("web", action, at, line, address, safe_route, method, status,
                        outcome, "high" if action == "nginx.injection_pattern" or status < 400 else "medium")


def ssh():
    configured = set()
    for keyfile in [Path("/root/.ssh/authorized_keys"), *Path("/home").glob("*/.ssh/authorized_keys")]:
        if keyfile.is_file():
            result = subprocess.run(["ssh-keygen", "-lf", str(keyfile)], capture_output=True, text=True, timeout=10)
            configured.update(re.findall(r"SHA256:[A-Za-z0-9+/=]+", result.stdout))
    for line in log_lines("auth.log*"):
        if "sshd[" not in line:
            continue
        try:
            at = timestamp(line.split()[0])
        except (ValueError, IndexError):
            continue
        if at < START:
            continue
        accepted = re.search(r"\bAccepted (\S+) for \S+ from (\S+)", line)
        denied = re.search(r"\bFailed \S+ for (?:invalid user )?\S+ from (\S+)|\bInvalid user \S+ from (\S+)", line)
        if accepted:
            fingerprint = re.search(r"SHA256:[A-Za-z0-9+/=]+", line)
            unusual = accepted[1] != "publickey" or (fingerprint and fingerprint[0] not in configured)
            yield event("ssh", "ssh.unrecognized_login" if unusual else "ssh.login_accepted", at, line, accepted[2],
                        outcome="success", severity="critical" if unusual else "info")
        elif denied:
            yield event("ssh", "ssh.login_denied", at, line, denied[1] or denied[2])


def fail2ban():
    for line in log_lines("fail2ban.log*"):
        match = re.search(r"\[(\w[\w-]*)\]\s+(Ban|Unban)\s+(\S+)", line)
        if not match:
            continue
        try:
            at = datetime.strptime(line[:23], "%Y-%m-%d %H:%M:%S,%f").astimezone(timezone.utc)
        except ValueError:
            continue
        if at >= START:
            ban = match[2] == "Ban"
            yield event("fail2ban", "fail2ban.ban" if ban else "fail2ban.unban", at, line,
                        match[3], outcome="blocked" if ban else "success", severity="high" if ban else "info")


def authentication():
    # GoTrue logs the authoritative response even when a client skips app telemetry.
    with subprocess.Popen(["docker", "logs", "--since", START.isoformat(), "supabase-auth"],
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors="replace") as process:
        for line in process.stdout:
            try:
                data = json.loads(line)
                at = timestamp(data["time"])
            except (ValueError, KeyError, TypeError):
                continue
            status = data.get("status")
            if data.get("method") != "POST" or data.get("path") not in ("/token", "/verify", "/otp", "/recover"):
                continue
            if status not in (400, 401, 403, 429):
                continue
            error = data.get("error_code")
            action = {
                "invalid_credentials": "auth.invalid_credentials",
                "otp_expired": "auth.expired_otp",
                "over_request_rate_limit": "auth.rate_limited",
                "bad_jwt": "auth.invalid_token",
                "refresh_token_not_found": "auth.invalid_token",
                "refresh_token_already_used": "auth.invalid_token",
                "session_not_found": "auth.invalid_token",
                "session_expired": "auth.invalid_token",
            }.get(error, "auth.rate_limited" if status == 429 else "auth.authentication_denied")
            yield event("auth", action, at, line, data.get("remote_addr"),
                        data["path"], "POST", status, severity="high" if status == 429 else "medium")
        if process.wait() != 0:
            raise OSError("GoTrue logs unavailable")

    # Successful authentications are recorded by GoTrue's database audit,
    # independently of client telemetry. Correlate only explicitly confirmed
    # incident accounts; other successful logins remain informational.
    sql = """
      BEGIN READ ONLY;
      SELECT json_build_object(
        'id', a.id, 'at', a.created_at, 'action', a.payload->>'action',
        'incident', EXISTS (
          SELECT 1 FROM public.audit_logs s
          WHERE s.action = 'security.unauthorized_account_contained'
            AND (lower(s.details->>'account') = lower(a.payload->>'actor_username')
              OR lower(s.details->>'account') = lower(a.payload->'traits'->>'user_email'))
        )
      ) FROM auth.audit_log_entries a
      WHERE a.created_at >= now() - interval '14 days'
        AND a.payload->>'action' IN ('login', 'user_signedup');
      ROLLBACK;
    """
    result = subprocess.run(
        ["docker", "exec", "-i", "supabase-db", "psql", "-X", "-qAt",
         "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1"],
        input=sql, text=True, capture_output=True, timeout=35, check=True,
    )
    for line in result.stdout.splitlines():
        data = json.loads(line)
        at = timestamp(data["at"])
        login = data["action"] == "login"
        action = "auth.confirmed_unauthorized_login" if data["incident"] and login else (
            "auth.confirmed_unauthorized_registration" if data["incident"] else (
                "auth.native_login" if login else "auth.native_registration"
            )
        )
        yield event("auth", action, at, str(data["id"]), outcome="success",
                    severity="critical" if data["incident"] else "info")


def configuration():
    path = ROOT / "configuration.json"
    try:
        old = json.loads(path.read_text())
    except FileNotFoundError:
        old = {"hashes": {}, "events": []}
    files = [
        *Path("/etc/nginx/conf.d").glob("axecloud*.conf"),
        *Path("/etc/nginx/snippets").glob("axecloud*.conf"),
        *Path("/etc/fail2ban").glob("jail*conf"),
        *Path("/etc/fail2ban/jail.d").glob("*"),
        Path("/etc/ssh/sshd_config"),
        *Path("/etc/ssh/sshd_config.d").glob("*.conf"),
        Path("/root/.ssh/authorized_keys"),
        *Path("/home").glob("*/.ssh/authorized_keys"),
    ]
    hashes = {str(p): hashlib.sha256(p.read_bytes()).hexdigest() for p in files if p.is_file()}
    rows = [row for row in old["events"] if timestamp(row["at"]) >= START]
    if old["hashes"]:
        for name in sorted(set(hashes) | set(old["hashes"])):
            if hashes.get(name) != old["hashes"].get(name):
                rows.append(event("configuration", "security.configuration_changed", NOW,
                                  name + str(NOW), route=name, outcome="success", severity="high"))
    atomic(path, {"hashes": hashes, "events": rows})
    return rows


def cloudflare():
    # A dedicated zone analytics read token can be provisioned in this root-only file.
    token_path = ROOT / "cloudflare-token"
    zone_path = ROOT / "cloudflare-zone"
    snapshot = ROOT / "cloudflare-events.json"
    if not token_path.is_file() or not zone_path.is_file():
        if snapshot.is_file():
            data = json.loads(snapshot.read_text())
            return data["rows"], "partial", data.get("updatedAt")
        return [], "unavailable", None
    if snapshot.is_file():
        cached = json.loads(snapshot.read_text())
        if cached.get("state") in ("ok", "partial") and NOW - timestamp(cached["updatedAt"]) < timedelta(minutes=30):
            return cached["rows"], cached.get("state", "partial"), cached["updatedAt"]
    token = token_path.read_text().strip()
    zone = zone_path.read_text().strip()
    if not re.fullmatch(r"[a-f0-9]{32}", zone):
        raise ValueError("invalid zone")
    rows = []
    partial = False
    start = NOW - timedelta(days=7)
    while start < NOW:
        end = min(start + timedelta(hours=6), NOW)
        query = ('query { viewer { zones(filter:{zoneTag:"' + zone + '"}) { '
                 'firewallEventsAdaptive(filter:{datetime_geq:"' + start.isoformat().replace("+00:00", "Z") +
                 '",datetime_lt:"' + end.isoformat().replace("+00:00", "Z") +
                 '"},limit:1000,orderBy:[datetime_DESC]) { datetime action clientIP clientCountryName clientRequestPath rayName source } } } }')
        request = urllib.request.Request("https://api.cloudflare.com/client/v4/graphql",
            data=json.dumps({"query": query}).encode(),
            headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"})
        with urllib.request.urlopen(request, timeout=15) as response:
            data = json.load(response)
        if data.get("errors"):
            raise ValueError("Cloudflare analytics query failed")
        items = data["data"]["viewer"]["zones"][0]["firewallEventsAdaptive"]
        partial |= len(items) >= 1000
        for item in items:
            action = item["action"]
            if action not in ("block", "challenge", "jschallenge", "managed_challenge", "log", "managed_challenge_bypassed", "managed_challenge_non_interactive_solved", "managed_challenge_interactive_solved"):
                continue
            at = timestamp(item["datetime"])
            blocked = action in ("block", "challenge", "jschallenge", "managed_challenge")
            rows.append(event("cloudflare", "cloudflare." + action, at,
                              item["rayName"] + action + item["source"], item["clientIP"],
                              item["clientRequestPath"].split("?")[0][:240],
                              outcome="blocked" if blocked else "response", severity="high" if blocked else "medium",
                              country=item["clientCountryName"]))
        start = end
    state = "partial" if partial else "ok"
    atomic(snapshot, {"rows": rows, "updatedAt": NOW.isoformat(), "state": state})
    return rows, state, NOW.isoformat()


def cloudflare_configuration():
    """Observe security ruleset versions using a read-only zone token."""
    token_path = ROOT / "cloudflare-token"
    zone_path = ROOT / "cloudflare-zone"
    if not token_path.is_file() or not zone_path.is_file():
        raise OSError("Cloudflare ruleset read credential not configured")
    zone = zone_path.read_text().strip()
    if not re.fullmatch(r"[a-f0-9]{32}", zone):
        raise ValueError("invalid zone")
    path = ROOT / "cloudflare-configuration.json"
    try:
        old = json.loads(path.read_text())
    except FileNotFoundError:
        old = {"versions": {}, "events": []}
    request = urllib.request.Request("https://api.cloudflare.com/client/v4/zones/" + zone + "/rulesets",
                                     headers={"Authorization": "Bearer " + token_path.read_text().strip()})
    with urllib.request.urlopen(request, timeout=15) as response:
        data = json.load(response)
    if not data.get("success"):
        raise ValueError("Cloudflare ruleset query failed")
    phases = {"http_request_firewall_custom", "http_request_firewall_managed", "http_ratelimit", "http_request_sbfm"}
    versions = {entry["id"]: [entry["phase"], entry.get("version"), entry.get("last_updated")]
                for entry in data["result"] if entry.get("phase") in phases}
    rows = [row for row in old["events"] if timestamp(row["at"]) >= START]
    if old["versions"]:
        for identity in sorted(set(versions) | set(old["versions"])):
            if versions.get(identity) == old["versions"].get(identity):
                continue
            values = versions.get(identity) or old["versions"][identity]
            rows.append(event("cloudflare_config", "security.cloudflare_rules_changed", NOW,
                              identity + str(NOW), route=values[0], outcome="success", severity="high"))
    atomic(path, {"versions": versions, "events": rows})
    return rows


def atomic(path, value):
    with tempfile.NamedTemporaryFile(mode="w", dir=ROOT, delete=False) as file:
        json.dump(value, file, separators=(",", ":"))
        tmp = Path(file.name)
    tmp.chmod(0o600)
    tmp.replace(path)


def main():
    ROOT.mkdir(mode=0o700, parents=True, exist_ok=True)
    collectors = {"web": nginx, "auth": authentication, "ssh": ssh, "fail2ban": fail2ban,
                  "configuration": configuration, "cloudflare_config": cloudflare_configuration}
    rows = []
    sources = {}
    for source, collector in collectors.items():
        try:
            batch = sorted(collector(), key=lambda row: row["at"], reverse=True)
            rows.extend(batch[:MAX_ROWS])
            sources[source] = "partial" if len(batch) > MAX_ROWS else "ok"
        except (OSError, ValueError, subprocess.SubprocessError):
            sources[source] = "unavailable"
    try:
        cf, state, updated = cloudflare()
        rows.extend(cf[:MAX_ROWS])
        sources["cloudflare"] = state
    except (OSError, ValueError, KeyError, IndexError):
        try:
            cached = json.loads((ROOT / "cloudflare-events.json").read_text())
            rows.extend(cached["rows"][:MAX_ROWS])
            updated = cached["updatedAt"]
            sources["cloudflare"] = "partial"
        except (OSError, ValueError, KeyError):
            updated = None
            sources["cloudflare"] = "unavailable"
    atomic(ROOT / "events.json", {"rows": rows, "sources": sources, "updatedAt": NOW.isoformat(), "cloudflareUpdatedAt": updated})


if __name__ == "__main__":
    main()
