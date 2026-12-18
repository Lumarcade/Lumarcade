import { ActionIcon, Anchor, Button, Chip, Group, Stack, Text } from "@mantine/core";
import { IconClockHour4, IconX } from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useRecentSearches } from "./useRecentSearches";

/**
 * The last few searches, under the Explore page's heading (1.6.0.43): a tap
 * repeats one, the × drops it, and Clear empties the list.
 */
export function RecentSearches() {
  const { t } = useTranslation();
  const { searches, remember, forget, clear } = useRecentSearches();
  if (searches.length === 0) {
    return null;
  }
  return (
    <Stack gap={8}>
      <Group gap={8} justify="space-between">
        <Group gap={6}>
          <IconClockHour4 size={16} color="var(--mantine-color-dimmed)" />
          <Text size="sm" fw={600}>
            {t("search.recent")}
          </Text>
        </Group>
        <Button variant="subtle" color="gray" size="compact-xs" onClick={clear}>
          {t("search.recentclear")}
        </Button>
      </Group>
      <Group gap={8}>
        {searches.map(query => (
          <Chip key={query} variant="light" checked={false} onClick={() => undefined}>
            <Group gap={4} wrap="nowrap">
              <Anchor
                onClick={() => remember(query)}
                c="inherit"
                underline="never"
                renderRoot={props => <Link to="/search/$query" params={{ query }} {...props} />}
              >
                {query}
              </Anchor>
              <ActionIcon
                size="xs"
                variant="transparent"
                color="gray"
                aria-label={t("search.recentforget", { query })}
                onClick={event => {
                  event.stopPropagation();
                  forget(query);
                }}
              >
                <IconX size={12} />
              </ActionIcon>
            </Group>
          </Chip>
        ))}
      </Group>
    </Stack>
  );
}
