from __future__ import annotations

import re

from sqlalchemy import create_engine, inspect, text
from sqlalchemy.engine.url import make_url
from sqlalchemy.orm import DeclarativeBase, sessionmaker
from sqlalchemy.pool import StaticPool

VALID_DB_NAME = re.compile(r"^[A-Za-z0-9_]+$")


class SocBase(DeclarativeBase):
    pass


def ensure_mysql_database_exists(database_url: str) -> None:
    """Tự động tạo database utf8mb4 trên MySQL (Laragon) nếu chưa tồn tại."""
    if not database_url.lower().startswith("mysql"):
        return
    url = make_url(database_url)
    db_name = url.database
    if not db_name or not VALID_DB_NAME.match(db_name):
        raise ValueError(f"Tên MySQL database không hợp lệ: {db_name!r}")

    import pymysql

    conn = pymysql.connect(
        host=url.host or "127.0.0.1",
        port=url.port or 3306,
        user=url.username or "root",
        password=url.password or "",
        charset="utf8mb4",
        autocommit=True,
    )
    try:
        with conn.cursor() as cur:
            cur.execute(
                f"CREATE DATABASE IF NOT EXISTS `{db_name}` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
            )
    finally:
        conn.close()


def make_soc_session_factory(database_url: str):
    lower = database_url.lower()
    if lower.startswith("sqlite"):
        kwargs: dict = {"connect_args": {"check_same_thread": False}}
        if database_url == "sqlite:///:memory:":
            kwargs["poolclass"] = StaticPool
        engine = create_engine(database_url, **kwargs)
    elif lower.startswith("mysql"):
        engine = create_engine(
            database_url,
            connect_args={"charset": "utf8mb4"},
            pool_pre_ping=True,
            pool_recycle=1800,
        )
    else:
        engine = create_engine(database_url, pool_pre_ping=True)

    session_local = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)
    return engine, session_local


def ensure_soc_schema_migrations(engine) -> None:
    """Tự động bổ sung các cột mới cho bảng có sẵn (MySQL Laragon / SQLite) mà không cần xóa DB cũ."""
    inspector = inspect(engine)
    if not inspector.has_table("security_events"):
        return
    existing_cols = {col["name"] for col in inspector.get_columns("security_events")}
    migrations = [
        ("ml_details_json", "ALTER TABLE security_events ADD COLUMN ml_details_json TEXT"),
        ("analyst_label", "ALTER TABLE security_events ADD COLUMN analyst_label VARCHAR(64)"),
        ("analyst_note", "ALTER TABLE security_events ADD COLUMN analyst_note VARCHAR(255)"),
        ("prev_hash", "ALTER TABLE security_events ADD COLUMN prev_hash VARCHAR(64)"),
        ("event_hash", "ALTER TABLE security_events ADD COLUMN event_hash VARCHAR(64)"),
    ]
    for col_name, ddl in migrations:
        if col_name not in existing_cols:
            with engine.begin() as conn:
                conn.execute(text(ddl))
