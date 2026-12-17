# Merge local 1.8.0.x branch (0281_vaultspace_gesture) with upstream 1.9.0
# (0289_photo_color_label_pick), move legacy AI Restore job_type 39 -> 41, and
# fix the final LongRunningJob.job_type choices regardless of graph traversal order.

from django.db import migrations, models


def move_ai_restore_job_type_to_41(apps, schema_editor):
    LongRunningJob = apps.get_model("api", "LongRunningJob")
    ids_to_move = [
        job.pk
        for job in LongRunningJob.objects.filter(job_type=39).only("pk", "result")
        if not (isinstance(job.result, dict) and "embedded" in job.result)
    ]
    if ids_to_move:
        LongRunningJob.objects.filter(pk__in=ids_to_move).update(job_type=41)


class Migration(migrations.Migration):
    dependencies = [
        ("api", "0281_vaultspace_gesture"),
        ("api", "0289_photo_color_label_pick"),
    ]

    operations = [
        migrations.RunPython(
            move_ai_restore_job_type_to_41,
            migrations.RunPython.noop,
        ),
        migrations.AlterField(
            model_name="longrunningjob",
            name="job_type",
            field=models.PositiveIntegerField(
                choices=[
                    (1, "Scan Photos"),
                    (2, "Generate Event Albums"),
                    (3, "Regenerate Event Titles"),
                    (4, "Train Faces"),
                    (5, "Delete Missing Photos"),
                    (7, "Scan Faces"),
                    (6, "Calculate Clip Embeddings"),
                    (8, "Find Similar Faces"),
                    (9, "Download Selected Photos"),
                    (10, "Download Models"),
                    (11, "Add Geolocation"),
                    (12, "Generate Tags"),
                    (13, "Generate Face Embeddings"),
                    (14, "Scan Missing Photos"),
                    (15, "Detect Duplicate Photos"),
                    (16, "Repair File Variants"),
                    (17, "Classify Media Categories"),
                    (18, "Extract Text (OCR)"),
                    (19, "Probe Videos"),
                    (20, "Import Uploads"),
                    (22, "Detect Stacks"),
                    (23, "Remove Photo Details from Thumbnails"),
                    (24, "Empty Trash"),
                    (25, "Generate Captions"),
                    (26, "Apply Date Rules"),
                    (27, "Write Metadata to Files"),
                    (28, "Read Shutter Speeds Again"),
                    (29, "Look Up Place Names"),
                    (30, "Move Photos"),
                    (31, "Deduplicate Faces"),
                    (32, "Check File Contents"),
                    (33, "Trash Photos Outside the Library"),
                    (34, "Make Video Posters"),
                    (35, "Rename Photos"),
                    (36, "Repair Turned Faces"),
                    (37, "Make Photo Placeholders"),
                    (38, "Remove Small Thumbnails"),
                    (39, "Embed Nature Photos"),
                    (40, "Measure Faces"),
                    (41, "AI Restore"),
                ]
            ),
        ),
    ]
