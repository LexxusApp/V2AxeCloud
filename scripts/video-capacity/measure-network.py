"""Run the same bounded packet-rate comparison on loopback and an external receiver."""

import argparse
import datetime
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time


# iperf3 applies the rate separately to each of the four streams.
CASES = [
    ("udp-1200-160", ["-u", "-l", "1200", "-b", "40M"]),
    ("udp-200-160", ["-u", "-l", "200", "-b", "40M"]),
    ("udp-1200-320", ["-u", "-l", "1200", "-b", "80M"]),
    ("tcp-320", ["-b", "80M"]),
    ("udp-200-160-bursts", ["-u", "-l", "200", "-b", "40M", "--pacing-timer", "20000"]),
    ("udp-1200-160-repeat", ["-u", "-l", "1200", "-b", "40M"]),
]


def now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def udp_errors():
    names, counter_values = [
        line.split()[1:] for line in Path("/proc/net/snmp").read_text().splitlines()
        if line.startswith("Udp:")
    ]
    keys = ("InErrors", "RcvbufErrors", "InCsumErrors")
    return {name: int(value) for name, value in zip(names, counter_values) if name in keys}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    parser.add_argument("--loopback-port", type=int)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    config = None
    iperf_env = os.environ.copy()
    if args.loopback_port is None:
        config = json.loads(os.environ.pop("AXE_NETWORK_CONFIG"))
        iperf_env.pop("AXE_NETWORK_CONFIG", None)
        if config["id"] != os.environ["AXE_NETWORK_ID"]:
            raise SystemExit("Diagnostic credential belongs to a different run")
        iperf_env["IPERF3_PASSWORD"] = config["password"]
    host = config["host"] if config else "127.0.0.1"
    port = config["port"] if config else args.loopback_port
    base = [
        "iperf3", "-c", host, "-p", str(port), "--connect-timeout", "4000",
        "--json", "-P", "4", "-t", "8", "-R", "-w", "2M",
    ]
    with tempfile.TemporaryDirectory() as temporary:
        if config:
            public_key = Path(temporary) / "iperf-public.pem"
            public_key.write_text(config["publicKey"], encoding="utf-8")
            base.extend(["--username", config["user"], "--rsa-public-key-path", str(public_key)])
        for index, (name, flags) in enumerate(CASES):
            started = now()
            before = udp_errors()
            run = subprocess.run(
                [*base, *flags], capture_output=True, text=True, env=iperf_env, timeout=22
            )
            after = udp_errors()
            finished = now()
            report = json.loads(run.stdout) if run.stdout else {}
            # Keep server and receiver statistics and wall clock times for joining to VPS counters.
            report["diagnostic"] = {
                "case": name, "start": started, "end": finished, "exit": run.returncode,
                "receiverUdpErrors": {key: after[key] - value for key, value in before.items()},
            }
            (args.output / f"{name}.json").write_text(json.dumps(report), encoding="utf-8")
            print(json.dumps(report["diagnostic"]), flush=True)
            if run.returncode:
                raise SystemExit(f"iperf3 failed during {name}")
            if index < len(CASES) - 1:
                time.sleep(3)


if __name__ == "__main__":
    main()
