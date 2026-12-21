import { MenuOutlined } from "@ant-design/icons";
import type { DragEndEvent } from "@dnd-kit/core";
import { DndContext } from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  arrayMove,
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Avatar, Space, Table, Tag, theme } from "antd";
import type { ColumnsType } from "antd/es/table";
import { useCourseContext } from "../data/CourseContext";
import {
  finishMarkers,
  spareSongsFollowFinish,
  type FinishMarker,
} from "../data/finishSongs";
import { usePlaylistContext } from "../data/PlaylistContext";
import { RuniflySong } from "../hooks/useSpotifyPlaylist";
import {
  songJumpRowClass,
  useSongJumpHighlight,
} from "./songJumpHighlight";

function formatTimeFromSeconds(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainingSeconds = seconds % 60;

  let timeString = "";

  if (hours > 0) {
    timeString += `${hours}:`;
  }

  timeString += `${minutes.toString()}:`;
  timeString += `${Math.round(remainingSeconds).toString().padStart(2, "0")}`;

  return timeString;
}

function finishCellBorder(
  markFinishBorder: boolean,
  colorSuccessBorder: string
): { style?: React.CSSProperties } {
  if (!markFinishBorder) return {};
  return { style: { borderBottom: `2px solid ${colorSuccessBorder}` } };
}

interface RowProps extends React.HTMLAttributes<HTMLTableRowElement> {
  "data-row-key": string;
}

const Row = ({ children, ...props }: RowProps) => {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: props["data-row-key"],
  });

  const style: React.CSSProperties = {
    ...props.style,
    transform: CSS.Transform.toString(transform && { ...transform, scaleY: 1 }),
    transition,
    ...(isDragging ? { position: "relative", zIndex: 9999 } : {}),
  };

  return (
    <tr {...props} ref={setNodeRef} style={style} {...attributes}>
      {React.Children.map(children, (child) => {
        if ((child as React.ReactElement).key === "sort") {
          return React.cloneElement(
            child as React.ReactElement<{ children?: React.ReactNode }>,
            {
              children: (
                <MenuOutlined
                  ref={setActivatorNodeRef}
                  style={{ touchAction: "none", cursor: "move" }}
                  {...listeners}
                />
              ),
            }
          );
        }
        return child;
      })}
    </tr>
  );
};

const SongList: React.FC = () => {
  const {
    sethoveredSong,
    hoveredSong,
    songs,
    loading,
    updateSongOrder,
    songJump,
  } = usePlaylistContext();
  const { distance } = useCourseContext();
  const {
    token: {
      borderRadiusSM,
      colorPrimary,
      colorPrimaryBg,
      colorSuccessBorder,
      colorText,
      colorTextSecondary,
      fontSizeSM,
      green8,
    },
  } = theme.useToken();

  const markers = useMemo(
    () => finishMarkers(songs, distance),
    [distance, songs]
  );
  const markFinishBorder = spareSongsFollowFinish(markers);

  const columns: ColumnsType<RuniflySong> = useMemo(() => {
    const finishBorder = (index?: number) =>
      finishCellBorder(
        markFinishBorder && markers[index ?? -1] === "finish",
        colorSuccessBorder
      );

    return [
      {
        key: "sort",
        width: 50,
        onCell: (_record, index) => finishBorder(index),
      },
      {
        title: "#",
        dataIndex: "index",
        render: (_: unknown, __: RuniflySong, index: number) => index + 1,
        width: 50,
        onCell: (_record, index) => finishBorder(index),
      },
      {
        title: "Title",
        dataIndex: "name",
        ellipsis: true,
        onCell: (_record, index) => finishBorder(index),
        render: (name: string, record: RuniflySong) => (
          <Space>
            <Avatar shape="square" src={record.albumArt}></Avatar>
            <Space orientation="vertical" size={0}>
              <strong>{name}</strong>
              {record.artistName}
            </Space>
          </Space>
        ),
      },
      {
        title: "Album",
        dataIndex: "albumName",
        ellipsis: true,
        onCell: (_record, index) => finishBorder(index),
        render: (albumName: string) => (
          <span style={{ color: colorText }}>{albumName}</span>
        ),
      },
      {
        title: "Song Time",
        dataIndex: "songDuration", //ms
        render: (songDuration: number) => (
          <span style={{ color: colorText }}>
            {formatTimeFromSeconds(songDuration)}
          </span>
        ),
        width: 100,
        onCell: (_record, index) => finishBorder(index),
      },
      {
        title: "KM",
        dataIndex: "lapFrom",
        width: 130,
        onCell: (_record, index) => finishBorder(index),
        render: (lapFrom: number, record: RuniflySong, index: number) => {
          const marker: FinishMarker | null = markers[index] ?? null;
          return (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "flex-start",
                gap: 2,
              }}
            >
              <span
                style={{
                  color: colorText,
                  fontVariantNumeric: "tabular-nums",
                  whiteSpace: "nowrap",
                }}
              >
                {lapFrom + " - " + record.lapTo}
              </span>
              {marker === "finish" && (
                <Tag
                  color="success"
                  style={{
                    marginInlineEnd: 0,
                    borderRadius: borderRadiusSM,
                    lineHeight: "18px",
                    whiteSpace: "nowrap",
                    color: green8,
                  }}
                >
                  Finish
                </Tag>
              )}
              {marker === "after-finish" && (
                <span
                  style={{
                    color: colorTextSecondary,
                    fontSize: fontSizeSM,
                    lineHeight: 1.3,
                    letterSpacing: "normal",
                    whiteSpace: "nowrap",
                  }}
                >
                  After finish
                </span>
              )}
            </div>
          );
        },
      },
      {
        title: "Race Time",
        render: (record: RuniflySong) => (
          <span style={{ color: colorText }}>
            {`${formatTimeFromSeconds(record.raceTimeFrom)} - ${formatTimeFromSeconds(
              record.raceTimeTo
            )}`}
          </span>
        ),
        width: 120,
        onCell: (_record, index) => finishBorder(index),
      },
    ];
  }, [
    borderRadiusSM,
    colorSuccessBorder,
    colorText,
    colorTextSecondary,
    fontSizeSM,
    green8,
    markFinishBorder,
    markers,
  ]);

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (active.id !== over?.id) {
      const activeIndex = songs.findIndex((i) => i.key === active.id);
      const overIndex = songs.findIndex((i) => i.key === over?.id);

      const newSongs = arrayMove(songs, activeIndex, overIndex);

      updateSongOrder(newSongs);
    }
  };

  const [tableHeight, setTableHeight] = useState(400);
  // ref is the Table ref.
  const tableRef = useRef<HTMLDivElement>(null);
  const { jumpHighlight, clearJumpHighlight } = useSongJumpHighlight(
    songJump,
    tableRef
  );

  useLayoutEffect(() => {
    const node = tableRef.current;
    if (!node) return;
    const { top } = node.getBoundingClientRect();

    // normally TABLE_HEADER_HEIGHT would be 55.
    setTableHeight(window.innerHeight - top - 65);
  }, [songs]);

  return (
    <div
      ref={tableRef}
      style={{
        ["--song-jump-bg" as string]: colorPrimaryBg,
        ["--song-jump-accent" as string]: colorPrimary,
      }}
    >
      <DndContext
        modifiers={[restrictToVerticalAxis]}
        onDragStart={clearJumpHighlight}
        onDragEnd={onDragEnd}
      >
        <SortableContext
          // rowKey array
          items={songs.map((i) => i.key)}
          strategy={verticalListSortingStrategy}
        >
          <Table
            components={{
              body: {
                row: Row,
              },
            }}
            onRow={(record: RuniflySong) => {
              return {
                onMouseEnter: () => {
                  sethoveredSong(record);
                },
                onMouseLeave: () => {
                  sethoveredSong(undefined);
                },
                className: songJumpRowClass(
                  record.key,
                  hoveredSong?.key,
                  jumpHighlight
                ),
                style: { opacity: 1 },
              };
            }}
            rowKey="key"
            columns={columns}
            dataSource={songs}
            loading={loading}
            scroll={{ y: tableHeight }}
            sticky={true}
            pagination={false}
            size="small"
          />
        </SortableContext>
      </DndContext>
    </div>
  );
};

export default SongList;
