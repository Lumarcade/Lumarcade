from collections.abc import Collection

from django.db import transaction
from django.db.models import Count

from api.models import User
from api.models.face import Face
from api.models.person import Person, PersonQuerySet, counted_face_q
from api.models.photo import visible_photo_q
from api.models.scopes import private_door_open


def set_people_hidden(user: User, person_ids: Collection[int], hidden: bool) -> int:
    people = Person.objects.owned_by(user).filter(
        kind=Person.KIND_USER, pk__in=person_ids
    )
    with transaction.atomic():
        locked = people.lock_for_update()
        Person.objects.filter(pk__in=locked).exclude(hidden=hidden).update(
            hidden=hidden
        )
    return len(locked)


def listed_people(
    people: PersonQuerySet,
    user: User,
    hidden: bool | None,
    min_photos: int | None,
) -> PersonQuerySet:
    if hidden is not None:
        people = people.filter(hidden=hidden)
    if min_photos is not None:
        people = _on_photos(people, user, min_photos)
    return people


def _on_photos(people: PersonQuerySet, user: User, min_photos: int) -> PersonQuerySet:
    faces = Face.objects.owned_by(user)
    if private_door_open():
        faces = faces.filter(visible_photo_q("photo__"), deleted=False)
    else:
        faces = faces.filter(counted_face_q())
    counted = (
        faces.filter(person__isnull=False)
        .values("person")
        .annotate(photos=Count("photo", distinct=True))
        .filter(photos__gte=min_photos)
        .values("person")
    )
    return people.filter(pk__in=counted)
