from __future__ import annotations

import re
from collections.abc import Generator

from sqlalchemy import create_engine
from sqlalchemy.engine.url import make_url
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker
from sqlalchemy.pool import StaticPool

VALID_DB_NAME = re.compile(r"^[A-Za-z0-9_]+$")


class Base(DeclarativeBase):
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


def build_engine(database_url: str):
    lower = database_url.lower()
    if lower.startswith("sqlite"):
        kwargs: dict = {"connect_args": {"check_same_thread": False}}
        if database_url == "sqlite:///:memory:":
            kwargs["poolclass"] = StaticPool
        return create_engine(database_url, **kwargs)

    if lower.startswith("mysql"):
        return create_engine(
            database_url,
            connect_args={"charset": "utf8mb4"},
            pool_pre_ping=True,
            pool_recycle=1800,
        )

    return create_engine(database_url, pool_pre_ping=True)


def make_session_factory(database_url: str):
    engine = build_engine(database_url)
    session_local = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)
    return engine, session_local


def session_dependency(session_local) -> Generator[Session, None, None]:
    db = session_local()
    try:
        yield db
    finally:
        db.close()
