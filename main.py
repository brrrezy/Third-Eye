"""
Legacy launcher retained for compatibility.

Use `python app.py` as the canonical entry point.
"""

import logging

import uvicorn

from app import app


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    logging.getLogger("third-eye-engine").info("Launching Third Eye Engine via legacy main.py")
    uvicorn.run(app, host="0.0.0.0", port=8000, log_level="info")
