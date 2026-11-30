"""Your own account: change email, change password, delete it."""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.main import app
from app.models import UserModel
from app.security import create_access_token
from app.services.auth import set_password

client = TestClient(app)
PASSWORD = "password123"  # make_user's password


def login(login_name, password):
    return client.post("/auth/login", json={"login": login_name, "password": password})


def test_change_email(db, make_user):
    alice = make_user("alice")
    r = client.patch("/auth/me/email", json={"email": "new@example.com", "password": PASSWORD}, headers=alice)
    assert r.status_code == 200 and r.json()["email"] == "new@example.com"
    assert client.get("/auth/me", headers=alice).json()["email"] == "new@example.com"
    assert login("new@example.com", PASSWORD).status_code == 200


def test_change_email_wrong_password(db, make_user):
    alice = make_user("alice")
    r = client.patch("/auth/me/email", json={"email": "new@example.com", "password": "wrong-one"}, headers=alice)
    assert r.status_code == 403 and r.json()["code"] == "wrong_password"
    assert client.get("/auth/me", headers=alice).json()["email"] == "alice@example.com"


def test_change_email_taken(db, make_user):
    alice = make_user("alice")
    make_user("bob")
    r = client.patch("/auth/me/email", json={"email": "BOB@Example.com", "password": PASSWORD}, headers=alice)
    assert r.status_code == 409 and r.json()["code"] == "email_taken"


def test_change_email_to_own_email_in_other_case(db, make_user):
    alice = make_user("alice")
    r = client.patch("/auth/me/email", json={"email": "ALICE@example.com", "password": PASSWORD}, headers=alice)
    assert r.status_code == 200 and r.json()["email"] == "ALICE@example.com"


def test_change_password(db, make_user):
    alice = make_user("alice")
    body = {"current_password": PASSWORD, "new_password": "brand new secret"}
    assert client.put("/auth/me/password", json=body, headers=alice).status_code == 204
    assert login("alice", PASSWORD).status_code == 401
    assert login("alice", "brand new secret").status_code == 200


def test_change_password_wrong_current(db, make_user):
    alice = make_user("alice")
    body = {"current_password": "wrong-one", "new_password": "brand new secret"}
    r = client.put("/auth/me/password", json=body, headers=alice)
    assert r.status_code == 403 and r.json()["code"] == "wrong_password"
    assert login("alice", PASSWORD).status_code == 200


def test_change_password_too_short(db, make_user):
    body = {"current_password": PASSWORD, "new_password": "7 chars"}
    assert client.put("/auth/me/password", json=body, headers=make_user("alice")).status_code == 422


def test_delete_own_account(db, make_user):
    alice = make_user("alice")
    assert client.post("/auth/me/delete", json={"password": PASSWORD}, headers=alice).status_code == 204
    r = client.get("/auth/me", headers=alice)
    assert r.status_code == 401 and r.json()["code"] == "invalid_token"
    assert login("alice", PASSWORD).status_code == 401
    user = db.scalar(select(UserModel).where(UserModel.username == "alice"))
    assert user is not None and user.deleted_at is not None  # a soft delete, like the admin's


def test_last_admin_cannot_delete_self(db):
    set_password(db, "admin", "admin-password-1")
    seed_admin = {"Authorization": f"Bearer {create_access_token(1)}"}
    r = client.post("/auth/me/delete", json={"password": "admin-password-1"}, headers=seed_admin)
    assert r.status_code == 409 and r.json()["code"] == "last_admin"
    assert db.get(UserModel, 1).deleted_at is None


@pytest.mark.parametrize(
    "method, path, body",
    [
        ("patch", "/auth/me/email", {"email": "x@example.com", "password": PASSWORD}),
        ("put", "/auth/me/password", {"current_password": PASSWORD, "new_password": "brand new secret"}),
        ("post", "/auth/me/delete", {"password": PASSWORD}),
    ],
)
def test_account_endpoints_need_login(db, method, path, body):
    r = client.request(method.upper(), path, json=body)
    assert r.status_code == 401 and r.json()["code"] == "not_authenticated"
