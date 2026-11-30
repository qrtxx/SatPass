from fastapi import APIRouter, Response, status

from app.db import DbSession
from app.dependencies import CurrentUser
from app.schemas import AccountDelete, EmailChange, ErrorResponse, LoginRequest, PasswordChange, Token, User, UserCreate
from app.services import auth as service

router = APIRouter(prefix="/auth", tags=["Auth"])

UNAUTHORIZED = {401: {"model": ErrorResponse, "description": "Not logged in, or the token is invalid or expired"}}


@router.post(
    "/register",
    response_model=User,
    status_code=status.HTTP_201_CREATED,
    responses={409: {"model": ErrorResponse, "description": "Username or email already taken"}},
)
def register(db: DbSession, data: UserCreate):
    return service.register_user(db, data)


@router.post(
    "/login",
    response_model=Token,
    summary="Log in with a username or email; returns a JWT access token",
    responses={401: {"model": ErrorResponse, "description": "Wrong username/email or password"}},
)
def login(db: DbSession, data: LoginRequest):
    return service.login(db, data)


@router.get("/me", response_model=User, summary="The logged-in user", responses=UNAUTHORIZED)
def me(user: CurrentUser):
    return user


WRONG_PASSWORD = {403: {"model": ErrorResponse, "description": "The password you re-typed is wrong"}}


@router.patch(
    "/me/email",
    response_model=User,
    summary="Change your email (re-type your password)",
    responses={**UNAUTHORIZED, **WRONG_PASSWORD, 409: {"model": ErrorResponse, "description": "Email already taken"}},
)
def change_email(db: DbSession, user: CurrentUser, data: EmailChange):
    return service.change_email(db, user, data.email, data.password)


@router.put(
    "/me/password",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Change your password",
    responses={**UNAUTHORIZED, **WRONG_PASSWORD},
)
def change_password(db: DbSession, user: CurrentUser, data: PasswordChange):
    service.change_password(db, user, data.current_password, data.new_password)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# POST, not DELETE: a DELETE with a body (the password) is poorly supported by clients and proxies.
@router.post(
    "/me/delete",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete your own account (soft delete; an admin can restore it)",
    responses={**UNAUTHORIZED, **WRONG_PASSWORD, 409: {"model": ErrorResponse, "description": "You are the only administrator"}},
)
def delete_own_account(db: DbSession, user: CurrentUser, data: AccountDelete):
    service.delete_own_account(db, user, data.password)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
