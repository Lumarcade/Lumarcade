from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("api", "0280_alter_user_cluster_selection_epsilon_and_more"),
    ]

    operations = [
        migrations.AddField(
            model_name="vaultspace",
            name="gesture_hash",
            field=models.CharField(blank=True, default="", max_length=256),
        ),
        migrations.AddField(
            model_name="vaultspace",
            name="gesture_enabled",
            field=models.BooleanField(default=False),
        ),
        migrations.AddField(
            model_name="vaultspace",
            name="default_unlock_method",
            field=models.CharField(
                choices=[("passphrase", "Passphrase"), ("gesture", "Gesture")],
                default="passphrase",
                max_length=16,
            ),
        ),
    ]
