from alembic import context

import app.models  # noqa: F401  (register tables)
from app.config import get_settings
from app.db import Base, make_engine

url = context.config.get_main_option("sqlalchemy.url") or get_settings().database_url
engine = make_engine(url)
with engine.connect() as conn:
    context.configure(connection=conn, target_metadata=Base.metadata)
    with context.begin_transaction():
        context.run_migrations()
