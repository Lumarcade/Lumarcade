from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("api", "0291_blind_box_visit")]

    operations = [
        migrations.AddField(
            model_name="longrunningjob",
            name="paused",
            field=models.BooleanField(default=False),
        ),
        migrations.AddField(
            model_name="longrunningjob",
            name="paused_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AlterField(
            model_name="queuedtask",
            name="status",
            field=models.CharField(
                choices=[
                    ("waiting", "Waiting"),
                    ("queued", "Queued"),
                    ("running", "Running"),
                    ("paused", "Paused"),
                    ("failed", "Failed"),
                    ("cancelled", "Cancelled"),
                ],
                default="queued",
                max_length=10,
            ),
        ),
    ]
