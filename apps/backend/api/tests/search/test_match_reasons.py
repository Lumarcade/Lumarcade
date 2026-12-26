from __future__ import annotations

import datetime
from unittest.mock import patch

from django.test import override_settings
from rest_framework.test import APITestCase

from api.models import Face, File, Person, Photo, PhotoOcr, Tag, UserPlace
from api.models.photo_caption import PhotoCaption
from api.models.photo_search import PhotoSearch, fold
from api.search.match_reasons import compute_match_reasons
from api.tests.utils import (
    create_test_face,
    create_test_person,
    create_test_photo,
    create_test_user,
)

PRIVATE_PORT = 8001
PASSPHRASE = "correct horse battery"
AT = datetime.datetime(2026, 6, 1, 12, 0, tzinfo=datetime.UTC)


def _attach_file(photo: Photo, path: str) -> None:
    file_obj = File.create(
        path,
        f"mr_{photo.pk}_{path}"[:64],
        File.IMAGE,
    )
    photo.main_file = file_obj
    photo.save(update_fields=["main_file"])


def _set_search_row(photo: Photo, *, captions: str = "", location: str = "") -> None:
    PhotoSearch.objects.update_or_create(
        photo=photo,
        defaults={
            "search_captions": captions,
            "search_location": location,
            "search_folded": fold(f"{captions} {location}".strip()),
        },
    )


@override_settings(PRIVATE_DOOR_PORT=PRIVATE_PORT)
class SearchMatchReasonsTest(APITestCase):
    def setUp(self) -> None:
        self.user = create_test_user(semantic_search_topk=0)
        self.other = create_test_user(semantic_search_topk=0)
        self.client.force_authenticate(user=self.user)

    def _grouped_items(self, params: dict[str, str]) -> dict[str, dict]:
        resp = self.client.get("/api/photos/searchlist/", params)
        self.assertEqual(resp.status_code, 200, resp.content)
        return {
            item["id"]: item
            for group in resp.json()["results"]
            for item in group["items"]
        }

    def _flat_items(
        self, params: dict[str, str], *, port: int | None = None
    ) -> dict[str, dict]:
        extra = {"SERVER_PORT": str(port)} if port is not None else {}
        resp = self.client.get("/api/photos/searchlist/", params, **extra)
        self.assertEqual(resp.status_code, 200, resp.content)
        return {item["id"]: item for item in resp.json()["results"]}

    def test_combined_fields(self):
        person = create_test_person(cluster_owner=self.user, name="小明")

        def add(**kwargs):
            photo = create_test_photo(
                owner=self.user, exif_timestamp=AT, is_screenshot=True, **kwargs
            )
            create_test_face(photo=photo, person=person)
            _set_search_row(photo, location="上海")
            PhotoOcr.objects.create(photo=photo, text="火车票", engine="ppocr")
            return photo

        photo = add()
        add(hidden=True)
        add(out_of_library=True)
        add(in_trashcan=True)
        params = dict(
            location_text="上海",
            ocr_text="火车票",
            person_text="小明",
            taken_after="2026-06-01",
            taken_before="2026-08-31",
            is_screenshot="true",
        )
        items = self._grouped_items(params)
        self.assertEqual(list(items), [str(photo.pk)])
        self.assertEqual(
            items[str(photo.pk)]["match_reasons"], ["ocr", "person", "location"]
        )
        for key, value in dict(
            location_text="北京",
            ocr_text="发票",
            person_text="小红",
            taken_after="2026-07-01",
            video="true",
        ).items():
            self.assertFalse(self._grouped_items({**params, key: value}), key)

    def test_individual_match_reasons_in_grouped_search(self) -> None:
        p_file = create_test_photo(owner=self.user, exif_timestamp=AT)
        _attach_file(p_file, "/library/2026/Harbor_Sunset.jpg")

        p_ocr = create_test_photo(owner=self.user, exif_timestamp=AT)
        PhotoOcr.objects.create(photo=p_ocr, text="Harbor Gate 12", engine="ppocr")

        p_caption = create_test_photo(owner=self.user, exif_timestamp=AT)
        PhotoCaption.objects.create(
            photo=p_caption,
            captions_json={"user_caption": "Quiet harbor at dusk"},
        )
        _set_search_row(p_caption, captions="Quiet harbor at dusk")

        p_person = create_test_photo(owner=self.user, exif_timestamp=AT)
        person = Person.objects.create(
            name="HarborMaster", kind=Person.KIND_USER, cluster_owner=self.user
        )
        Face.objects.create(
            photo=p_person,
            person=person,
            location_top=0,
            location_right=10,
            location_bottom=10,
            location_left=0,
        )
        _set_search_row(p_person, captions="HarborMaster")

        p_location = create_test_photo(owner=self.user, exif_timestamp=AT)
        _set_search_row(p_location, location="Sydney Harbor")

        p_tag = create_test_photo(owner=self.user, exif_timestamp=AT)
        tag = Tag.objects.create(name="HarborView", owner=self.user)
        tag.photos.add(p_tag)

        items = self._grouped_items({"search": "harbor"})
        self.assertEqual(items[str(p_file.pk)]["match_reasons"], ["filename"])
        self.assertEqual(items[str(p_ocr.pk)]["match_reasons"], ["ocr"])
        self.assertEqual(items[str(p_caption.pk)]["match_reasons"], ["caption"])
        self.assertEqual(items[str(p_person.pk)]["match_reasons"], ["person"])
        self.assertEqual(items[str(p_location.pk)]["match_reasons"], ["location"])
        self.assertEqual(items[str(p_tag.pk)]["match_reasons"], ["tag"])

    def test_user_place_and_multi_reason_ordering(self) -> None:
        p_multi = create_test_photo(owner=self.user, exif_timestamp=AT)
        _attach_file(p_multi, "/library/alpine_lake.jpg")
        PhotoOcr.objects.create(photo=p_multi, text="Alpine Trail", engine="ppocr")
        place = UserPlace.objects.create(
            name="Alpine Cabin",
            owner=self.user,
            center_lat=46.5,
            center_lon=7.9,
            radius_m=500,
        )
        place.photos.add(p_multi)

        items = self._grouped_items({"search": "alpine"})
        self.assertEqual(
            items[str(p_multi.pk)]["match_reasons"],
            ["filename", "ocr", "location"],
        )

    def test_ranked_and_size_sorted_modes_attach_match_reasons(self) -> None:
        self.user.semantic_search_topk = 50
        self.user.save(update_fields=["semantic_search_topk"])

        p = create_test_photo(owner=self.user, exif_timestamp=AT, size=2048)
        _attach_file(p, "/library/receipt_2026.jpg")
        PhotoOcr.objects.create(photo=p, text="receipt total 99", engine="ppocr")

        with patch(
            "api.search.ranked.calculate_query_embeddings",
            side_effect=ValueError("no ml"),
        ):
            ranked_items = self._flat_items({"search": "receipt"})
        self.assertEqual(ranked_items[str(p.pk)]["match_reasons"], ["filename", "ocr"])

        with patch(
            "api.search.ranked.calculate_query_embeddings",
            side_effect=ValueError("no ml"),
        ):
            size_items = self._flat_items({"search": "receipt", "sort": "largest"})
        self.assertEqual(size_items[str(p.pk)]["match_reasons"], ["filename", "ocr"])

    def test_empty_search_does_not_attach_match_reasons(self) -> None:
        p = create_test_photo(owner=self.user, exif_timestamp=AT, rating=5)
        _attach_file(p, "/library/sunset.jpg")

        items = self._grouped_items({"rating_min": "4"})
        self.assertIn(str(p.pk), items)
        self.assertNotIn("match_reasons", items[str(p.pk)])

    def test_private_trash_and_other_user_isolation(self) -> None:
        lib_photo = create_test_photo(owner=self.user, exif_timestamp=AT)
        _attach_file(lib_photo, "/library/secret_plan.jpg")

        private_photo = create_test_photo(
            owner=self.user,
            exif_timestamp=AT,
            out_of_library=True,
            hidden=True,
        )
        _attach_file(private_photo, "/vault/secret_plan.jpg")
        PhotoOcr.objects.create(
            photo=private_photo, text="secret_plan confidential", engine="ppocr"
        )

        trashed_photo = create_test_photo(
            owner=self.user, exif_timestamp=AT, in_trashcan=True
        )
        _attach_file(trashed_photo, "/library/secret_plan_trash.jpg")

        other_photo = create_test_photo(owner=self.other, exif_timestamp=AT)
        _attach_file(other_photo, "/library/secret_plan_other.jpg")

        # Library port: only library photo is returned; private/trashed/other never leak
        items = self._grouped_items({"search": "secret_plan"})
        self.assertEqual(list(items.keys()), [str(lib_photo.pk)])
        self.assertEqual(items[str(lib_photo.pk)]["match_reasons"], ["filename"])

        # Direct defensive check on compute_match_reasons
        direct = compute_match_reasons(
            [lib_photo, private_photo, trashed_photo], "secret_plan", self.user
        )
        self.assertEqual(list(direct.keys()), [str(lib_photo.pk)])

        # Unlock private door on port 8001: only owner's private photo is returned
        resp_pass = self.client.post(
            "/api/vault/passphrase/",
            {"passphrase": PASSPHRASE},
            content_type="application/json",
        )
        self.assertEqual(resp_pass.status_code, 200)
        resp_unlock = self.client.post(
            "/api/vault/unlock/",
            {"passphrase": PASSPHRASE},
            content_type="application/json",
            SERVER_PORT=str(PRIVATE_PORT),
        )
        self.assertEqual(resp_unlock.status_code, 200)
        self.client.cookies["vault_grant"] = resp_unlock.json()["token"]

        resp_private = self.client.get(
            "/api/photos/searchlist/",
            {"search": "secret_plan"},
            SERVER_PORT=str(PRIVATE_PORT),
        )
        self.assertEqual(resp_private.status_code, 200, resp_private.content)
        private_items = {
            item["id"]: item
            for group in resp_private.json()["results"]
            for item in group["items"]
        }
        self.assertEqual(list(private_items.keys()), [str(private_photo.pk)])
        self.assertEqual(
            private_items[str(private_photo.pk)]["match_reasons"],
            ["filename", "ocr"],
        )
