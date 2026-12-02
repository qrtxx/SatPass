from app.db import with_psycopg


def test_host_urls_get_the_installed_driver():
    # Neon and Render hand out postgresql:// (or postgres://) URLs; only psycopg 3 is installed.
    neon = "postgresql://u:p@ep-x.neon.tech/satpass?sslmode=require"
    assert with_psycopg(neon) == "postgresql+psycopg://u:p@ep-x.neon.tech/satpass?sslmode=require"
    assert with_psycopg("postgres://u:p@h/db") == "postgresql+psycopg://u:p@h/db"
    assert with_psycopg("postgresql+psycopg://u:p@h/db") == "postgresql+psycopg://u:p@h/db"
