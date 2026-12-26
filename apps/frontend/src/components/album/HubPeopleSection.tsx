import { shownPeople, useFetchPeopleAlbumsQuery } from "../../api_client/albums/hooks";
import { useListFailure } from "../common/useListFailure";
import { HubPeopleRow } from "./HubPeopleRow";

export function HubPeopleSection() {
  const peopleQuery = useFetchPeopleAlbumsQuery();
  const { data: peopleAlbums, isLoading: isLoadingPeople } = peopleQuery;
  const peopleFailure = useListFailure(peopleQuery);
  return (
    <HubPeopleRow
      people={peopleAlbums && shownPeople(peopleAlbums)}
      isLoading={isLoadingPeople}
      error={peopleFailure}
    />
  );
}
