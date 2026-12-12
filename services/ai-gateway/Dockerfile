FROM python:3.12-slim

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY gateway_app ./gateway_app

ENV GATEWAY_HOST=0.0.0.0
ENV GATEWAY_PORT=8000
ENV SOC_DB_PATH=/data/security_soc.db

RUN mkdir -p /data
EXPOSE 8000

CMD ["uvicorn", "gateway_app.main:app", "--host", "0.0.0.0", "--port", "8000"]
