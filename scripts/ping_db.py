"""Quick DB latency measurement script."""
import time
import statistics
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))

from dotenv import load_dotenv
load_dotenv(os.path.join(os.path.dirname(os.path.dirname(__file__)), ".env"))

from sqlalchemy import create_engine, text

url = os.environ["DATABASE_URL"]
engine = create_engine(url, pool_pre_ping=True, pool_size=1, max_overflow=0)

samples = []
print(f"Target: {url.split('@')[-1] if '@' in url else url}")
print("Measuring round-trip latency (10 pings)...\n")

for i in range(10):
    t0 = time.perf_counter()
    with engine.connect() as conn:
        conn.execute(text("SELECT 1"))
    ms = (time.perf_counter() - t0) * 1000
    samples.append(ms)
    print(f"  ping {i+1:2d}: {ms:7.1f} ms")

print()
print(f"  Min : {min(samples):.1f} ms")
print(f"  Avg : {statistics.mean(samples):.1f} ms")
print(f"  P95 : {sorted(samples)[max(0, int(len(samples)*0.95)-1)]:.1f} ms")
print(f"  Max : {max(samples):.1f} ms")
print()
avg = statistics.mean(samples)
if avg < 50:
    verdict = "🟢 FAST — excellent sub-50ms latency"
elif avg < 150:
    verdict = "🟡 GOOD — typical cloud latency"
elif avg < 400:
    verdict = "🟠 SLOW — high latency, may impact UX"
else:
    verdict = "🔴 VERY SLOW — consider a closer region"
print(f"  Verdict: {verdict}")
