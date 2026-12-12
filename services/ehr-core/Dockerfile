FROM python:3.12-slim

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY ehr_app ./ehr_app

ENV EHR_HOST=0.0.0.0
ENV EHR_PORT=8001
ENV EHR_DB_PATH=/data/ehr_core.db

RUN mkdir -p /data
EXPOSE 8001

CMD ["uvicorn", "ehr_app.main:app", "--host", "0.0.0.0", "--port", "8001"]
