import json

from django.db import migrations, models
from django.db.models import Q


def _encode_constance(value: str) -> str:
    try:
        from constance.codecs import dumps

        return dumps(value)
    except Exception:
        return json.dumps(value)


def upgrade_face_recognition_defaults(apps, schema_editor):
    User = apps.get_model("api", "User")
    User.objects.filter(min_samples=1).update(min_samples=2)
    User.objects.filter(cluster_selection_epsilon=0.95).update(
        cluster_selection_epsilon=0.0
    )

    Constance = None
    for app_label in ("constance", "database"):
        try:
            Constance = apps.get_model(app_label, "Constance")
            break
        except LookupError:
            continue
    if Constance is None:
        return

    old_encoded = _encode_constance("buffalo_sc")
    new_encoded = _encode_constance("antelopev2")
    Constance.objects.filter(
        Q(key="FACE_RECOGNITION_MODEL")
        & (Q(value=old_encoded) | Q(value='"buffalo_sc"'))
    ).update(value=new_encoded)


class Migration(migrations.Migration):
    dependencies = [
        ("api", "0293_duplicate_quick_match_reasons_tags"),
    ]

    operations = [
        migrations.AlterField(
            model_name="user",
            name="min_samples",
            field=models.IntegerField(default=2),
        ),
        migrations.AlterField(
            model_name="user",
            name="cluster_selection_epsilon",
            field=models.FloatField(default=0.0),
        ),
        migrations.AddField(
            model_name="face",
            name="pose_yaw",
            field=models.FloatField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="face",
            name="pose_pitch",
            field=models.FloatField(blank=True, null=True),
        ),
        migrations.RunPython(
            upgrade_face_recognition_defaults, migrations.RunPython.noop
        ),
    ]
