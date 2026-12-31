"""Standalone movie library models, completely isolated from Photo/Face/VaultItem."""

from __future__ import annotations

from django.conf import settings
from django.db import models


class MovieLibraryConfig(models.Model):
    """Per-user standalone movie folder root and optional TMDB scraping settings."""

    owner = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="movie_library_config",
    )
    root_path = models.CharField(max_length=1024, blank=True, default="")
    tmdb_api_key = models.CharField(max_length=256, blank=True, default="")
    tmdb_enabled = models.BooleanField(default=False)
    last_scanned_at = models.DateTimeField(null=True, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "api_movie_library_config"

    def __str__(self) -> str:
        return f"MovieLibraryConfig({self.owner_id}, root={self.root_path})"


class MovieItem(models.Model):
    """An indexed movie file outside the main photo library and 8001 private space."""

    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="movie_items",
    )
    file_path = models.CharField(max_length=1024)
    rel_dir = models.CharField(max_length=512, blank=True, default="", db_index=True)
    title = models.CharField(max_length=512)
    duration_sec = models.FloatField(default=0.0)
    width = models.IntegerField(null=True, blank=True)
    height = models.IntegerField(null=True, blank=True)
    file_size = models.BigIntegerField(default=0)
    poster_path = models.CharField(max_length=1024, blank=True, default="")
    subtitles_json = models.JSONField(default=list, blank=True)
    tmdb_id = models.IntegerField(null=True, blank=True)
    tmdb_poster_path = models.CharField(max_length=1024, blank=True, default="")
    overview = models.TextField(blank=True, default="")
    rating = models.FloatField(null=True, blank=True)
    release_year = models.IntegerField(null=True, blank=True, db_index=True)
    genres_json = models.JSONField(default=list, blank=True)
    position_sec = models.FloatField(default=0.0)
    last_watched_at = models.DateTimeField(null=True, blank=True, db_index=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "api_movie_item"
        constraints = [
            models.UniqueConstraint(
                fields=["owner", "file_path"],
                name="unique_movie_owner_path",
            )
        ]

    def __str__(self) -> str:
        return f"MovieItem({self.pk}, {self.title})"
