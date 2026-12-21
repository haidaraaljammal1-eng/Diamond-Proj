# Internal licence OCR. Model weights are mounted at runtime and are not copied into this image.
FROM python:3.12.10-slim-bookworm

RUN apt-get update \
  && apt-get install -y --no-install-recommends tesseract-ocr libgl1 libglib2.0-0 libgomp1 \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY requirements.txt requirements-api.txt requirements-ppocrv5.txt ./
RUN python -m venv /app/.venv \
  && /app/.venv/bin/pip install --upgrade pip \
  && /app/.venv/bin/pip install --no-cache-dir -r requirements.txt -r requirements-api.txt \
  && python -m venv /app/.venv_ppocrv5 \
  && /app/.venv_ppocrv5/bin/pip install --upgrade pip \
  && /app/.venv_ppocrv5/bin/pip install --no-cache-dir -r requirements-ppocrv5.txt

COPY config ./config
COPY frozen ./frozen
COPY scripts ./scripts
COPY services ./services

ENV LICENSE_TESSERACT_CMD=/usr/bin/tesseract \
    LICENSE_PPOCRV5_PYTHON=/app/.venv_ppocrv5/bin/python \
    LICENSE_JOBS_ROOT=/tmp/license-jobs \
    PYTHONUNBUFFERED=1

EXPOSE 8020
CMD ["/app/.venv/bin/python", "-m", "uvicorn", "services.uae_license_api.main:app", "--host", "0.0.0.0", "--port", "8020"]
