import { Switch } from "antd";
import { useCourseContext } from "../data/CourseContext";

const TOGGLE_LABEL = "Reverse course";

const ReverseCourse = () => {
  const { courseFromFile, reversed, setReversed } = useCourseContext();

  if (!courseFromFile) return null;

  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
      <Switch
        aria-label={TOGGLE_LABEL}
        checked={reversed}
        onChange={setReversed}
      />
      <span>{TOGGLE_LABEL}</span>
    </span>
  );
};

export default ReverseCourse;
