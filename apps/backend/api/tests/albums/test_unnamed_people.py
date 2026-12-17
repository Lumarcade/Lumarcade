from rest_framework import status
from rest_framework.test import APITestCase

from api.faces.clustering_gate import enough_new_faces, _state_of
from api.models import Face, Person
from api.tests.utils import create_test_face, create_test_photo, create_test_user


class UnnamedPeopleTests(APITestCase):
    def setUp(self):
        self.user = create_test_user()
        self.client.force_authenticate(user=self.user)

        self.photo = create_test_photo(owner=self.user)
        self.named = Person.objects.create(
            name="Alice",
            kind=Person.KIND_USER,
            cluster_owner=self.user,
            face_count=1,
        )
        create_test_face(photo=self.photo, person=self.named)

        self.cluster_person = Person.objects.create(
            name="Unknown 1",
            kind=Person.KIND_CLUSTER,
            cluster_owner=self.user,
            face_count=1,
        )
        self.cluster_face = create_test_face(
            photo=self.photo,
            person=self.cluster_person,
        )

        self.catch_all = Person.objects.create(
            name=Person.UNKNOWN_PERSON_NAME,
            kind=Person.KIND_UNKNOWN,
            cluster_owner=self.user,
            face_count=1,
        )

    def test_default_list_hides_cluster_and_include_unnamed_shows_it(self):
        default_res = self.client.get("/api/persons/")
        self.assertEqual(default_res.status_code, status.HTTP_200_OK)
        default_ids = [p["id"] for p in default_res.data["results"]]
        self.assertEqual(default_ids, [self.named.id])

        unnamed_res = self.client.get("/api/persons/?include_unnamed=1")
        self.assertEqual(unnamed_res.status_code, status.HTTP_200_OK)
        unnamed_ids = {p["id"] for p in unnamed_res.data["results"]}
        self.assertEqual(unnamed_ids, {self.named.id, self.cluster_person.id})
        self.assertNotIn(self.catch_all.id, unnamed_ids)

    def test_renaming_cluster_person_promotes_to_user_person(self):
        detail_res = self.client.get(f"/api/persons/{self.cluster_person.id}/")
        self.assertEqual(detail_res.status_code, status.HTTP_200_OK)

        patch_res = self.client.patch(
            f"/api/persons/{self.cluster_person.id}/",
            {"newPersonName": "Bob"},
            format="json",
        )
        self.assertEqual(patch_res.status_code, status.HTTP_200_OK)

        self.cluster_person.refresh_from_db()
        self.assertEqual(self.cluster_person.name, "Bob")
        self.assertEqual(self.cluster_person.kind, Person.KIND_USER)

    def test_initial_bootstrap_clustering_gate_allows_small_libraries(self):
        fresh_user = create_test_user()
        photo = create_test_photo(owner=fresh_user)
        create_test_face(photo=photo, person=None)
        state = _state_of(fresh_user)
        self.assertTrue(enough_new_faces(fresh_user, state))
