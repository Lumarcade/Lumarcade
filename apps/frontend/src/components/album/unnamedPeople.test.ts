/**
 * Who the naming queue offers (1.6.0.50): the clusters the model named, most
 * faces first, never a person the user already named.
 */
import { describe, expect, it } from "vitest";
import type { Person } from "../../api_client/albums/hooks";
import { isAutoNamed, unnamedPeople } from "./unnamedPeople";

const person = (id: string, name: string, faceCount: number): Person =>
  ({
    id,
    name,
    face_count: faceCount,
    video: false,
    face_photo_url: "",
    face_url: "",
    group_ids: [],
    birth_date: null,
    hidden: false,
  }) as Person;

describe("unnamedPeople", () => {
  it("knows the clustering's own names", () => {
    expect(isAutoNamed("Unknown 01")).toBe(true);
    expect(isAutoNamed("Unknown 120")).toBe(true);
    expect(isAutoNamed("Unknown")).toBe(false);
    expect(isAutoNamed("Anna")).toBe(false);
    expect(isAutoNamed("Unknown person")).toBe(false);
  });

  it("offers only the auto-named people, the most faces first", () => {
    const people = [
      person("1", "Anna", 900),
      person("2", "Unknown 02", 12),
      person("3", "Unknown 01", 1100),
      person("4", "Unknown 03", 90),
    ];

    expect(unnamedPeople(people).map(entry => entry.id)).toEqual(["3", "4", "2"]);
  });

  it("offers nothing when every person has a name", () => {
    expect(unnamedPeople([person("1", "Anna", 3)])).toEqual([]);
  });
});
