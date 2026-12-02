"""Profile simulated requests in a disposable data directory, never production data.

Run from the repository root: python backend/tests/profile_resources.py [--ocr]
Results are local measurements, not a 1 GB Linux deployment acceptance test.
"""
import argparse
import asyncio
import ctypes
import json
import os
from pathlib import Path
import sys
import tempfile
import time


def memory_mb():
    if os.name == "nt":
        class Counters(ctypes.Structure):
            _fields_ = [("cb", ctypes.c_ulong), ("PageFaultCount", ctypes.c_ulong)] + [
                (name, ctypes.c_size_t) for name in (
                    "PeakWorkingSetSize", "WorkingSetSize", "QuotaPeakPagedPoolUsage",
                    "QuotaPagedPoolUsage", "QuotaPeakNonPagedPoolUsage", "QuotaNonPagedPoolUsage",
                    "PagefileUsage", "PeakPagefileUsage",
                )
            ]
        counters = Counters()
        counters.cb = ctypes.sizeof(counters)
        process = ctypes.c_void_p(-1)
        if not ctypes.windll.psapi.GetProcessMemoryInfo(process, ctypes.byref(counters), counters.cb):
            raise ctypes.WinError()
        return {"rss_mb": round(counters.WorkingSetSize / 2**20, 1), "peak_rss_mb": round(counters.PeakWorkingSetSize / 2**20, 1)}
    import resource
    rss = next(line.split()[1] for line in Path("/proc/self/status").read_text().splitlines() if line.startswith("VmRSS:"))
    return {"rss_mb": round(int(rss) / 1024, 1), "peak_rss_mb": round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024, 1)}


def one_cpu():
    if os.name == "nt":
        process = ctypes.c_void_p(-1)
        allowed, system = ctypes.c_size_t(), ctypes.c_size_t()
        if not ctypes.windll.kernel32.GetProcessAffinityMask(process, ctypes.byref(allowed), ctypes.byref(system)):
            raise ctypes.WinError()
        if not ctypes.windll.kernel32.SetProcessAffinityMask(process, ctypes.c_size_t(allowed.value & -allowed.value)):
            raise ctypes.WinError()
    else:
        os.sched_setaffinity(0, {min(os.sched_getaffinity(0))})


async def profile(include_ocr):
    from httpx import ASGITransport, AsyncClient
    from app.full_app import app
    print(json.dumps({"stage": "app_import", **memory_mb()}), flush=True)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        setup = await client.post("/api/auth/setup", json={"username": "profile-demo", "display_name": "资源测试", "password": "profile-demo-only"})
        setup.raise_for_status()
        started = time.perf_counter()
        result = await client.post("/api/auth/login", json={"username": "profile-demo", "password": "profile-demo-only"})
        result.raise_for_status()
        client.headers["Authorization"] = "Bearer " + result.json()["token"]
        login_ms = round((time.perf_counter() - started) * 1000, 1)
        for index in range(1000):
            response = await client.post("/api/items", json={"category": "note", "title": f"模拟资料 {index}", "data": {"content": "demo " * 200}})
            response.raise_for_status()
        durations = []
        for _ in range(10):
            started = time.perf_counter()
            response = await client.get("/api/items")
            response.raise_for_status()
            assert len(response.json()) == 1000
            durations.append(round((time.perf_counter() - started) * 1000, 1))
        print(json.dumps({"stage": "1000_items", "login_ms": login_ms, "list_ms_min": min(durations), "list_ms_max": max(durations), **memory_mb()}), flush=True)
        if include_ocr:
            import io
            from PIL import Image, ImageDraw
            image = Image.new("RGB", (1280, 800), "white")
            draw = ImageDraw.Draw(image)
            for row in range(8):
                draw.text((50, 50 + row * 70), f"DEMO DOCUMENT {row} TEST ONLY 2026", fill="black", font_size=32)
            content = io.BytesIO()
            image.save(content, format="PNG")
            for label in ("ocr_cold", "ocr_warm"):
                started = time.perf_counter()
                response = await client.post("/api/ocr/document", files={"file": ("demo.png", content.getvalue(), "image/png")})
                print(json.dumps({"stage": label, "status": response.status_code, "elapsed_s": round(time.perf_counter() - started, 2), **memory_mb()}), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--ocr", action="store_true")
    arguments = parser.parse_args()
    one_cpu()
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    with tempfile.TemporaryDirectory(prefix="secretapp-resource-") as directory:
        os.environ["SECRET_APP_DATA_DIR"] = directory
        print(json.dumps({"platform": sys.platform, "cpu_affinity": "one logical CPU", "memory_limit": "not enforced", "data": "temporary simulated data"}), flush=True)
        asyncio.run(profile(arguments.ocr))
