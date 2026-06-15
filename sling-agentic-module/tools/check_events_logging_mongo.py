"""Confirm Mongo analytics are logging + dashboards return shapes.
Run on the box:  PYTHONPATH=. .venv/bin/python tools/check_events_logging_mongo.py"""
import asyncio
import datetime as dt

from dotenv import load_dotenv

load_dotenv(".env")


async def main():
    from src.services.finder import analytics_store as A
    from src.services.finder import insights

    db = A._db()
    # write probe + readback + cleanup
    n = await A.record_events([{"eventType": "__probe__", "deviceId": "verify"}])
    cnt = await db[A.EVENTS].count_documents({"eventType": "__probe__"})
    await db[A.EVENTS].delete_many({"eventType": "__probe__"})
    print(f"WRITE {'OK' if n and cnt else 'FAIL'}  (wrote={n}, readback={cnt})")

    lo = dt.datetime.utcnow() - dt.timedelta(days=7)
    real = await db[A.EVENTS].count_documents({"createdAt": {"$gte": lo}})
    print(f"events last 7d: {real}")

    ov = await insights.overview(7)
    print(f"overview funnel: {ov.get('funnel')}  dau={ov.get('dau')}")
    print("VERDICT:", "✅ analytics logging on Mongo" if n and cnt else "❌ writes failing")


if __name__ == "__main__":
    asyncio.run(main())
