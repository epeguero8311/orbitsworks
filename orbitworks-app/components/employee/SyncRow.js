import { Text } from "react-native";
import { fontSizes } from "../../lib/theme";
import { makeStyles } from "../../lib/makeStyles";
import { ACTION_LABELS, rowNote, STATUS_LABELS, STATUS_TONES } from "../../lib/punchQueueLogic";
import ListRow from "../ui/ListRow";
import StatusPill from "../ui/StatusPill";

// One punch or comment on the Sync tab: what it was, when and a detail
// ("Today, 9:05 AM - Main St" for a punch, the start of the note for a
// comment), and its status. Punch capture fix (12/06): no Failed state, no
// red, no Remove - at most a calm note (rowNote), e.g. "Saved. Photo didn't
// upload - your admin will review." or "Saved on this phone. It will keep
// trying to send."
export default function SyncRow({ item, whenLabel, detail, divider }) {
  const styles = useStyles();
  const sub = detail ? `${whenLabel} - ${detail}` : whenLabel;
  const note = rowNote(item);

  return (
    <ListRow divider={divider} right={<StatusPill label={STATUS_LABELS[item.status] || item.status} tone={STATUS_TONES[item.status]} />}>
      <Text style={styles.action}>{ACTION_LABELS[item.action] || item.action}</Text>
      <Text style={styles.sub}>{sub}</Text>
      {note ? <Text style={styles.note}>{note}</Text> : null}
    </ListRow>
  );
}

const useStyles = makeStyles((colors) => ({
  action: { fontSize: fontSizes.md, fontWeight: "700", color: colors.text },
  sub: { fontSize: fontSizes.sm, color: colors.subtext, marginTop: 2 },
  note: { fontSize: fontSizes.sm, color: colors.subtext, marginTop: 4 },
}));
