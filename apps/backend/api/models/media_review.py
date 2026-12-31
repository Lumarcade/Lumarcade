"""Per-photo AIGC and NSFW detection signals and review state."""

from __future__ import annotations

from django.db import models


class AigcStatus(models.TextChoices):
    PENDING = "pending", "Pending"
    CONFIRMED = "confirmed", "Confirmed"
    IGNORED = "ignored", "Ignored"


class NsfwStatus(models.TextChoices):
    PENDING = "pending", "Pending"
    IGNORED = "ignored", "Ignored"
    MOVED_TO_VAULT = "moved_to_vault", "Moved to vault"


class MediaReviewSignal(models.Model):
    """Stores AIGC/NSFW scores and review outcomes without altering the core Photo table."""

    photo = models.OneToOneField(
        "Photo",
        on_delete=models.CASCADE,
        related_name="review_signal",
        primary_key=True,
    )
    aigc_score = models.FloatField(null=True, blank=True, db_index=True)
    aigc_source = models.CharField(max_length=64, blank=True, default="")
    aigc_peak_frame_score = models.FloatField(null=True, blank=True)
    aigc_status = models.CharField(
        max_length=16,
        choices=AigcStatus.choices,
        default=AigcStatus.PENDING,
        db_index=True,
    )
    nsfw_score = models.FloatField(null=True, blank=True, db_index=True)
    nsfw_status = models.CharField(
        max_length=20,
        choices=NsfwStatus.choices,
        default=NsfwStatus.PENDING,
        db_index=True,
    )
    scanned_at = models.DateTimeField(null=True, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "api_media_review_signal"

    def __str__(self) -> str:
        return f"ReviewSignal({self.photo_id}, aigc={self.aigc_score}, nsfw={self.nsfw_score})"
