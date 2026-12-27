from __future__ import annotations

from app.config import load_settings


def test_load_settings_empty_compose_defaults_resolve_to_none(monkeypatch) -> None:
    for key in (
        "DISCOGS_TOKEN",
        "DISCOGS_USERNAME",
        "DISCOGS_ENV_FILE",
        "LLM_ENV_FILE",
        "LLM_API_KEY",
        "OPENROUTER_API_KEY",
        "LLM_BASE_URL",
        "OPENROUTER_API_URL",
        "LLM_MODEL",
        "SHOWCASE_EXPORT_DIR",
        "SHOWCASE_TITLE",
        "SHOWCASE_GITHUB_URL",
        "SHOWCASE_PUBLIC_URL",
        "VINYL_AUTH_ENV_FILE",
        "VINYL_CSRF_TRUSTED_ORIGINS",
        "LEGACY_VINYL_DIR",
    ):
        monkeypatch.setenv(key, "")

    settings = load_settings()

    assert settings.discogs_token is None
    assert settings.discogs_username is None
    assert settings.discogs_env_file is None
    assert settings.llm_env_file is None
    assert settings.llm_api_key is None
    assert settings.llm_configured is False
    assert settings.llm_base_url == "https://openrouter.ai/api/v1"
    assert settings.llm_model == "google/gemini-2.5-flash-lite"
    assert settings.showcase_export_dir is None
    assert settings.showcase_title == "Vinyl Archive"
    assert settings.showcase_github_url is None
    assert settings.showcase_public_url is None
    assert settings.auth_env_file is None
    assert settings.csrf_trusted_origins == ()
    assert settings.legacy_vinyl_dir is None


def test_load_settings_plain_discogs_token_without_env_file(monkeypatch) -> None:
    monkeypatch.setenv("DISCOGS_TOKEN", "  pat-example-token  ")
    monkeypatch.setenv("DISCOGS_ENV_FILE", "")
    monkeypatch.delenv("DISCOGS_USERNAME", raising=False)

    settings = load_settings()

    assert settings.discogs_token == "pat-example-token"
    assert settings.discogs_env_file is None
    assert settings.discogs_username is None
