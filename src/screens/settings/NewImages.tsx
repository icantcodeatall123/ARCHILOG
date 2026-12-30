import { useSettings } from "@/ipc/queries";
import { strings } from "@/strings";
import { Switch } from "@/components/ui/controls";
import { Row, Section, useSave } from "./parts";

const s = strings.settings;

/** What Archilog does with an image when it arrives (D-169). */
export function NewImages() {
  const settings = useSettings();
  const save = useSave();
  return (
    <Section id="new" title={s.sections.new}>
      <Row label={s.cropNewArt} hint={s.cropNewArtHint}>
        <Switch checked={settings.data?.cropNewArt ?? true} onChange={(v) => void save({ cropNewArt: v })} label={s.cropNewArt} />
      </Row>
    </Section>
  );
}
