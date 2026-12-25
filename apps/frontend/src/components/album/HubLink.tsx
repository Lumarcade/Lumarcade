import { Text, UnstyledButton } from "@mantine/core";
import type { Icon as TablerIcon } from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import classes from "./AlbumSection.module.css";

export function HubLink({
  to,
  label,
  icon: Icon,
  note,
}: {
  to: string;
  label: string;
  icon: TablerIcon;
  note?: string;
}) {
  return (
    <UnstyledButton aria-label={label} component={Link} to={to} p="md" className={classes.hubLink}>
      <Icon size={28} stroke={1.6} />
      <Text fw={600} size="sm">
        {label}
      </Text>
      {note && (
        <Text size="xs" c="dimmed">
          {note}
        </Text>
      )}
    </UnstyledButton>
  );
}
