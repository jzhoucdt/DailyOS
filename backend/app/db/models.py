from datetime import UTC, date, datetime, time
from typing import Annotated, Any
from uuid import UUID, uuid4

from sqlalchemy import (
    JSON,
    BigInteger,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    MetaData,
    String,
    Text,
    Time,
    UniqueConstraint,
    Uuid,
    false,
    func,
    text,
    true,
)
from sqlalchemy.schema import conv
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    metadata = MetaData(
        naming_convention={
            "ix": "ix_%(table_name)s_%(column_0_N_name)s",
            "uq": "uq_%(table_name)s_%(column_0_N_name)s",
            "ck": "ck_%(table_name)s_%(constraint_name)s",
            "fk": "fk_%(table_name)s_%(column_0_N_name)s_%(referred_table_name)s",
            "pk": "pk_%(table_name)s",
        }
    )
    type_annotation_map = {datetime: DateTime(timezone=True)}


UUIDPrimaryKey = Annotated[UUID, mapped_column(Uuid, primary_key=True, default=uuid4)]
CreatedAt = Annotated[datetime, mapped_column(server_default=func.now())]
JSON_DOCUMENT = JSONB(none_as_null=True).with_variant(JSON(none_as_null=True), "sqlite")


class Versioned:
    version: Mapped[int] = mapped_column(server_default=text("1"))
    created_at: Mapped[CreatedAt]
    updated_at: Mapped[datetime] = mapped_column(
        server_default=func.now(), onupdate=func.now()
    )


class UserOwned:
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))


class SyncEntity(UserOwned, Versioned):
    id: Mapped[UUIDPrimaryKey]
    deleted_at: Mapped[datetime | None]


class User(Versioned, Base):
    __tablename__ = "users"
    __table_args__ = (
        # Include the owner and defer creation in PostgreSQL to break the DDL cycle.
        ForeignKeyConstraint(
            ("id", "avatar_file_id"),
            ("attachments.user_id", "attachments.id"),
            use_alter=True,
        ),
    )

    id: Mapped[UUIDPrimaryKey]
    phone_e164: Mapped[str | None] = mapped_column(String(16), unique=True)
    username: Mapped[str | None] = mapped_column(String(64), unique=True)
    email: Mapped[str | None] = mapped_column(String(254), unique=True)
    password_hash: Mapped[str | None] = mapped_column(String(255))
    is_admin: Mapped[bool] = mapped_column(server_default=false())
    is_active: Mapped[bool] = mapped_column(server_default=true())
    invited_by_code_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("invite_codes.id", ondelete="SET NULL", use_alter=True)
    )
    nickname: Mapped[str | None] = mapped_column(Text)
    bio: Mapped[str | None] = mapped_column(Text)
    avatar_file_id: Mapped[UUID | None]
    custom_theme: Mapped[dict[str, Any] | None] = mapped_column(JSON_DOCUMENT)
    custom_theme_updated_at: Mapped[datetime | None]


class InviteCode(Base):
    __tablename__ = "invite_codes"
    __table_args__ = (CheckConstraint("max_uses >= 1", name="max_uses"),)

    id: Mapped[UUIDPrimaryKey]
    code: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    note: Mapped[str | None] = mapped_column(Text)
    max_uses: Mapped[int] = mapped_column(server_default=text("1"))
    used_count: Mapped[int] = mapped_column(server_default=text("0"))
    expires_at: Mapped[datetime | None]
    revoked_at: Mapped[datetime | None]
    created_by: Mapped[UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    created_at: Mapped[CreatedAt] = mapped_column(default=lambda: datetime.now(UTC))


class SystemAnnouncement(Base):
    __tablename__ = "system_announcements"
    __table_args__ = (
        CheckConstraint("length(trim(title)) > 0", name="title"),
        CheckConstraint("length(trim(message)) > 0", name="message"),
        CheckConstraint("level IN ('info', 'warning', 'maintenance')", name="level"),
        CheckConstraint(
            "starts_at IS NULL OR ends_at IS NULL OR ends_at > starts_at",
            name="time_window",
        ),
    )

    id: Mapped[UUIDPrimaryKey]
    title: Mapped[str] = mapped_column(String(255))
    message: Mapped[str] = mapped_column(Text)
    level: Mapped[str] = mapped_column(String(16), server_default=text("'info'"))
    starts_at: Mapped[datetime | None]
    ends_at: Mapped[datetime | None]
    is_active: Mapped[bool] = mapped_column(server_default=true())
    dismissible: Mapped[bool] = mapped_column(server_default=true())
    created_by: Mapped[UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    created_at: Mapped[CreatedAt] = mapped_column(default=lambda: datetime.now(UTC))


class UserIdentity(Base):
    __tablename__ = "user_identities"
    __table_args__ = (
        UniqueConstraint("provider", "subject", name="uq_user_identities_provider_subject"),
    )

    id: Mapped[UUIDPrimaryKey]
    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    provider: Mapped[str] = mapped_column(String(255))
    subject: Mapped[str] = mapped_column(String(255))
    email: Mapped[str | None] = mapped_column(String(255))
    created_at: Mapped[CreatedAt]


class OIDCExchangeCode(Base):
    __tablename__ = "oidc_exchange_codes"

    code_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    expires_at: Mapped[datetime] = mapped_column(index=True)


class UserPreference(Versioned, Base):
    __tablename__ = "user_preferences"

    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), primary_key=True)
    prefs_json: Mapped[dict[str, Any]] = mapped_column(
        JSON_DOCUMENT, server_default=text("'{}'")
    )


class SmsOtpCode(Base):
    __tablename__ = "sms_otp_codes"
    __table_args__ = (
        Index("ix_sms_otp_codes_phone_e164_created_at", "phone_e164", "created_at"),
    )

    id: Mapped[UUIDPrimaryKey]
    phone_e164: Mapped[str] = mapped_column(String(16))
    code_hash: Mapped[str] = mapped_column(Text)
    attempts: Mapped[int] = mapped_column(server_default=text("0"))
    max_attempts: Mapped[int] = mapped_column(server_default=text("5"))
    expires_at: Mapped[datetime]
    consumed_at: Mapped[datetime | None]
    request_ip: Mapped[str | None] = mapped_column(String(45))
    created_at: Mapped[CreatedAt]


class DeviceSession(UserOwned, Versioned, Base):
    __tablename__ = "device_sessions"
    __table_args__ = (
        UniqueConstraint("user_id", "id"),
        ForeignKeyConstraint(
            ("user_id", "rotated_to_id"),
            ("device_sessions.user_id", "device_sessions.id"),
        ),
        Index("ix_device_sessions_user_id_family_id", "user_id", "family_id"),
        Index("ix_device_sessions_user_id_client_id", "user_id", "client_id"),
    )

    id: Mapped[UUIDPrimaryKey]
    client_id: Mapped[str | None] = mapped_column(String(128))
    device_name: Mapped[str] = mapped_column(Text)
    platform: Mapped[str] = mapped_column(String(32))
    refresh_token_hash: Mapped[str] = mapped_column(Text, unique=True)
    family_id: Mapped[UUID]
    used_at: Mapped[datetime | None]
    rotated_to_id: Mapped[UUID | None]
    expires_at: Mapped[datetime]
    revoked_at: Mapped[datetime | None]
    last_active_at: Mapped[datetime] = mapped_column(server_default=func.now())
    last_ip: Mapped[str | None] = mapped_column(String(45))


class McpToken(UserOwned, Versioned, Base):
    __tablename__ = "mcp_tokens"
    __table_args__ = (Index("ix_mcp_tokens_user_id", "user_id"),)

    id: Mapped[UUIDPrimaryKey]
    key_prefix: Mapped[str] = mapped_column(String(32), index=True)
    token_hash: Mapped[str] = mapped_column(Text, unique=True)
    name: Mapped[str] = mapped_column(Text)
    scopes_json: Mapped[list[str]] = mapped_column(
        JSON_DOCUMENT, server_default=text("'[]'")
    )
    expires_at: Mapped[datetime | None]
    revoked_at: Mapped[datetime | None]
    last_used_at: Mapped[datetime | None]
    last_ip: Mapped[str | None] = mapped_column(String(45))


class CalendarFeedToken(UserOwned, Base):
    __tablename__ = "calendar_feed_tokens"
    __table_args__ = (
        Index(
            "uq_calendar_feed_tokens_user_id_active",
            "user_id",
            unique=True,
            postgresql_where=text("revoked_at IS NULL"),
            sqlite_where=text("revoked_at IS NULL"),
        ),
    )

    id: Mapped[UUIDPrimaryKey]
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    created_at: Mapped[CreatedAt]
    revoked_at: Mapped[datetime | None]


class McpOAuthGrant(UserOwned, Base):
    """Refresh-token family state for the MCP OAuth server.

    One row per issued refresh token. Rotation marks the previous row revoked
    and records the successor jti so a replayed old refresh token is rejected.
    """

    __tablename__ = "mcp_oauth_grants"
    __table_args__ = (
        Index("uq_mcp_oauth_grants_refresh_jti", "refresh_jti", unique=True),
        Index("ix_mcp_oauth_grants_user_id", "user_id"),
    )

    id: Mapped[UUIDPrimaryKey]
    refresh_jti: Mapped[str] = mapped_column(String(64), unique=True)
    client_id: Mapped[str] = mapped_column(Text)
    scopes_json: Mapped[list[str]] = mapped_column(
        JSON_DOCUMENT, server_default=text("'[]'")
    )
    revoked_at: Mapped[datetime | None]
    rotated_to_jti: Mapped[str | None] = mapped_column(String(64))
    expires_at: Mapped[datetime]
    created_at: Mapped[CreatedAt]


class McpOAuthAuthorizationCode(Base):
    __tablename__ = "mcp_oauth_authorization_codes"

    code_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    expires_at: Mapped[datetime]
    consumed_at: Mapped[datetime | None]


class Project(SyncEntity, Base):
    __tablename__ = "projects"
    __table_args__ = (
        UniqueConstraint("user_id", "id"),
        ForeignKeyConstraint(
            ("user_id", "parent_id"), ("projects.user_id", "projects.id")
        ),
        Index("ix_projects_user_id_parent_id", "user_id", "parent_id"),
    )

    parent_id: Mapped[UUID | None]
    name: Mapped[str] = mapped_column(Text)
    color_hex: Mapped[str | None] = mapped_column(String(7))
    icon: Mapped[str | None] = mapped_column(Text)
    sort_order: Mapped[int] = mapped_column(BigInteger, server_default=text("0"))
    is_folder: Mapped[bool] = mapped_column(server_default=false())


class Tag(SyncEntity, Base):
    __tablename__ = "tags"
    __table_args__ = (
        Index(
            "uq_tags_user_id_name_active",
            "user_id",
            "name",
            unique=True,
            postgresql_where=text("deleted_at IS NULL"),
            sqlite_where=text("deleted_at IS NULL"),
        ),
    )

    name: Mapped[str] = mapped_column(Text)
    color_hex: Mapped[str | None] = mapped_column(String(7))
    opacity: Mapped[float] = mapped_column(server_default=text("0.85"))
    sort_order: Mapped[int] = mapped_column(BigInteger, server_default=text("0"))


class Task(SyncEntity, Base):
    __tablename__ = "tasks"
    __table_args__ = (
        UniqueConstraint("user_id", "id"),
        ForeignKeyConstraint(
            ("user_id", "project_id"), ("projects.user_id", "projects.id")
        ),
        CheckConstraint("priority BETWEEN 0 AND 3", name="priority"),
        CheckConstraint("status IN ('todo', 'completed', 'abandoned')", name="status"),
        Index("ix_tasks_user_id_project_id", "user_id", "project_id"),
        Index("ix_tasks_user_id_start_at", "user_id", "start_at"),
        Index("ix_tasks_user_id_end_at", "user_id", "end_at"),
        Index("uq_tasks_user_id_ical_uid", "user_id", "ical_uid", unique=True),
    )

    project_id: Mapped[UUID | None]
    title: Mapped[str] = mapped_column(Text)
    content: Mapped[str | None] = mapped_column(Text)
    priority: Mapped[int] = mapped_column(server_default=text("0"))
    status: Mapped[str] = mapped_column(String(16), server_default="todo")
    is_all_day: Mapped[bool] = mapped_column(server_default=false())
    start_at: Mapped[datetime | None]
    end_at: Mapped[datetime | None]
    due_at: Mapped[datetime | None]
    timezone: Mapped[str | None] = mapped_column(String(64))
    rrule_json: Mapped[dict[str, Any] | None] = mapped_column(JSON_DOCUMENT)
    ical_uid: Mapped[str | None] = mapped_column(String(255))
    ical_component: Mapped[str | None] = mapped_column(String(6))
    caldav_resource_name: Mapped[str | None] = mapped_column(String(255))
    tag_ids_json: Mapped[list[str]] = mapped_column(
        JSON_DOCUMENT, server_default=text("'[]'")
    )
    reminder_offsets_json: Mapped[list[int]] = mapped_column(
        JSON_DOCUMENT, server_default=text("'[]'")
    )
    sort_order: Mapped[int] = mapped_column(BigInteger, server_default=text("0"))
    completed_at: Mapped[datetime | None]


class Subtask(SyncEntity, Base):
    __tablename__ = "subtasks"
    __table_args__ = (
        ForeignKeyConstraint(("user_id", "task_id"), ("tasks.user_id", "tasks.id")),
        Index("ix_subtasks_user_id_task_id", "user_id", "task_id"),
    )

    task_id: Mapped[UUID]
    title: Mapped[str] = mapped_column(Text)
    is_completed: Mapped[bool] = mapped_column(server_default=false())
    sort_order: Mapped[int] = mapped_column(BigInteger, server_default=text("0"))


class TaskComment(SyncEntity, Base):
    __tablename__ = "task_comments"
    __table_args__ = (
        ForeignKeyConstraint(("user_id", "task_id"), ("tasks.user_id", "tasks.id")),
        CheckConstraint("kind IN ('comment', 'log', 'ai_note')", name="kind"),
        Index("ix_task_comments_user_id_task_id", "user_id", "task_id"),
    )

    task_id: Mapped[UUID]
    content: Mapped[str] = mapped_column(Text)
    kind: Mapped[str] = mapped_column(String(16), server_default="comment")


class Attachment(SyncEntity, Base):
    __tablename__ = "attachments"
    __table_args__ = (
        UniqueConstraint("user_id", "id"),
        ForeignKeyConstraint(("user_id", "task_id"), ("tasks.user_id", "tasks.id")),
        CheckConstraint("size_bytes >= 0", name=conv("ck_attachments_size_bytes_non_negative")),
        Index("ix_attachments_user_id_task_id", "user_id", "task_id"),
    )

    task_id: Mapped[UUID | None]
    filename: Mapped[str] = mapped_column(Text)
    mime_type: Mapped[str] = mapped_column(Text)
    size_bytes: Mapped[int] = mapped_column(BigInteger)
    sha256: Mapped[str] = mapped_column(String(64))
    storage_path: Mapped[str] = mapped_column(Text)


class SmartFilter(SyncEntity, Base):
    __tablename__ = "smart_filters"
    __table_args__ = (
        Index("ix_smart_filters_user_id_sort_order", "user_id", "sort_order"),
    )

    name: Mapped[str] = mapped_column(Text)
    icon: Mapped[str | None] = mapped_column(Text)
    color_hex: Mapped[str | None] = mapped_column(String(7))
    query_json: Mapped[dict[str, Any]] = mapped_column(JSON_DOCUMENT)
    sort_order: Mapped[int] = mapped_column(BigInteger, server_default=text("0"))


class FocusSession(SyncEntity, Base):
    __tablename__ = "focus_sessions"
    __table_args__ = (
        ForeignKeyConstraint(("user_id", "task_id"), ("tasks.user_id", "tasks.id")),
        CheckConstraint("mode IN ('pomodoro', 'stopwatch')", name="mode"),
        CheckConstraint(
            "status IN ('running', 'paused', 'completed', 'abandoned')", name="status"
        ),
        Index("ix_focus_sessions_user_id_task_id", "user_id", "task_id"),
        Index("ix_focus_sessions_user_id_started_at", "user_id", "started_at"),
    )

    task_id: Mapped[UUID | None]
    mode: Mapped[str] = mapped_column(String(16))
    status: Mapped[str] = mapped_column(String(16), server_default="running")
    planned_minutes: Mapped[int | None]
    actual_seconds: Mapped[int] = mapped_column(server_default=text("0"))
    note: Mapped[str | None] = mapped_column(Text)
    started_at: Mapped[datetime]
    ended_at: Mapped[datetime | None]


class Habit(SyncEntity, Base):
    __tablename__ = "habits"
    __table_args__ = (UniqueConstraint("user_id", "id"),)

    name: Mapped[str] = mapped_column(Text)
    icon: Mapped[str | None] = mapped_column(Text)
    color_hex: Mapped[str | None] = mapped_column(String(7))
    frequency_json: Mapped[dict[str, Any]] = mapped_column(JSON_DOCUMENT)
    target_count: Mapped[int] = mapped_column(server_default=text("1"))
    reminder_time: Mapped[time | None] = mapped_column(Time)
    archived_at: Mapped[datetime | None]
    sort_order: Mapped[int] = mapped_column(BigInteger, server_default=text("0"))


class HabitCheckin(SyncEntity, Base):
    __tablename__ = "habit_checkins"
    __table_args__ = (
        ForeignKeyConstraint(("user_id", "habit_id"), ("habits.user_id", "habits.id")),
        Index(
            "uq_habit_checkins_habit_id_checkin_date_active",
            "habit_id",
            "checkin_date",
            unique=True,
            postgresql_where=text("deleted_at IS NULL"),
            sqlite_where=text("deleted_at IS NULL"),
        ),
        Index("ix_habit_checkins_user_id_habit_id", "user_id", "habit_id"),
    )

    habit_id: Mapped[UUID]
    checkin_date: Mapped[date] = mapped_column(Date)
    timezone: Mapped[str] = mapped_column(String(64))
    count: Mapped[int] = mapped_column(server_default=text("1"))
    note: Mapped[str | None] = mapped_column(Text)


class SyncChangelog(UserOwned, Base):
    __tablename__ = "sync_changelog"
    __table_args__ = (
        CheckConstraint("op IN ('upsert', 'delete')", name="op"),
        Index("ix_sync_changelog_user_id_seq", "user_id", "seq"),
        {"sqlite_autoincrement": True},
    )

    seq: Mapped[int] = mapped_column(
        BigInteger().with_variant(Integer(), "sqlite"),
        primary_key=True,
        autoincrement=True,
    )
    entity_type: Mapped[str] = mapped_column(String(64))
    entity_id: Mapped[UUID]
    op: Mapped[str] = mapped_column(String(8))
    version: Mapped[int]
    payload_json: Mapped[dict[str, Any]] = mapped_column(
        JSON_DOCUMENT, server_default=text("'{}'")
    )
    created_at: Mapped[CreatedAt]


class ProcessedMutation(UserOwned, Base):
    __tablename__ = "processed_mutations"

    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), primary_key=True)
    client_mutation_id: Mapped[UUID] = mapped_column(primary_key=True)
    seq: Mapped[int] = mapped_column(BigInteger)
    result_json: Mapped[dict[str, Any]] = mapped_column(JSON_DOCUMENT)
    created_at: Mapped[CreatedAt]


class AppRelease(Base):
    __tablename__ = "app_releases"
    __table_args__ = (
        CheckConstraint("platform IN ('windows', 'android')", name="platform"),
        UniqueConstraint("platform", "version_code"),
    )

    id: Mapped[UUIDPrimaryKey]
    platform: Mapped[str] = mapped_column(String(16))
    version_name: Mapped[str] = mapped_column(Text)
    version_code: Mapped[int]
    changelog: Mapped[str] = mapped_column(Text)
    download_url: Mapped[str] = mapped_column(Text)
    sha256: Mapped[str] = mapped_column(String(64))
    signature: Mapped[str] = mapped_column(Text)
    is_mandatory: Mapped[bool] = mapped_column(server_default=false())
    published_at: Mapped[datetime] = mapped_column(server_default=func.now())
