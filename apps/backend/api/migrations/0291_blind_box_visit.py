from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("api", "0290_merge_1_9_0")]
    operations = [
        migrations.CreateModel(
            name="BlindBoxVisit",
            fields=[
                ("id", models.AutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("owner", models.ForeignKey(on_delete=models.CASCADE, to="api.user")),
                ("photo", models.ForeignKey(on_delete=models.CASCADE, to="api.photo")),
                ("drawn_at", models.DateTimeField(auto_now=True)),
                ("current_round", models.BooleanField(default=True)),
            ],
            options={
                "constraints": [models.UniqueConstraint(fields=["owner", "photo"], name="blind_box_owner_photo")],
                "indexes": [models.Index(fields=["owner", "-drawn_at"], name="blind_box_recent")],
            },
        ),
    ]
