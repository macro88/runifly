import React, { useRef, useState } from "react";
import { UploadOutlined } from "@ant-design/icons";
import { Button, Card, theme } from "antd";
import { ElevationGraph } from "./ElevationGraph";

import { parseFile, totalDistance } from "../utils/gpxUtils";
import { useCourseContext } from "../data/CourseContext";

interface CourseViewerProps {
  onFileDrop: (file: File) => void;
}

const CourseViewer: React.FC<CourseViewerProps> = ({ onFileDrop }) => {
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { gpx, setDistance, setName, setGpx } = useCourseContext();
  const {
    token: { borderRadiusLG, colorPrimary },
  } = theme.useToken();

  const handleDragEnter = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);
  };

  const handleClick = () => {
    fileInputRef.current?.click();
  };

  const loadCourseFile = async (file: File) => {
    if (!file.name.endsWith(".gpx")) {
      console.log("Invalid file type. Only .gpx files are allowed.");
      return;
    }

    const loadedGpx = await parseFile(file);
    setGpx(loadedGpx);
    setName(loadedGpx.name);
    setDistance(Number((totalDistance(loadedGpx) / 1000).toFixed(2)));
    if (onFileDrop) onFileDrop(file);
  };

  const handleDrop = async (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);

    const file = event.dataTransfer.files[0];
    if (!file) return;
    await loadCourseFile(file);
  };

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    void loadCourseFile(file);
  };

  return (
    <div style={{ width: "100%" }}>
      <input
        type="file"
        ref={fileInputRef}
        style={{ display: "none" }}
        onChange={handleFileChange}
        accept=".gpx"
        aria-label="Course GPX file"
        multiple={false}
      />
      <div
        className={`course-viewer ${isDragging ? "dragging" : ""}`}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragEnter}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        style={{
          width: "100%",
          border: isDragging
            ? `2px dashed ${colorPrimary}`
            : "2px solid transparent",
          borderRadius: borderRadiusLG,
          boxSizing: "border-box",
          transition: "none",
        }}
      >
        {gpx && (
          <Card
            size="small"
            extra={
              <Button
                size="small"
                icon={<UploadOutlined />}
                onClick={handleClick}
              >
                Load GPX
              </Button>
            }
            styles={{
              header: { minHeight: 36, padding: "4px 12px" },
              body: { padding: 12 },
            }}
          >
            <div style={{ height: 176 }}>
              <ElevationGraph />
            </div>
          </Card>
        )}
      </div>
    </div>
  );
};

export default CourseViewer;
