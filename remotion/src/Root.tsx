import React from "react";
import {
  Composition,
  CalculateMetadataFunction,
  staticFile,
} from "remotion";
import { Video } from "./Video";
import {
  Timeline,
  VideoProps,
  defaultTimeline,
  totalDurationSeconds,
} from "./types";

const DEFAULT_PROJECT = "video_001";

async function loadTimeline(project: string): Promise<Timeline> {
  const rel = `projects/${project}/timeline.json`;
  try {
    // staticFile() trỏ đúng public/ khi Studio + render
    const res = await fetch(staticFile(rel));
    if (!res.ok) {
      console.warn(`[Root] Không đọc được timeline: ${rel} (${res.status})`);
      return defaultTimeline;
    }
    return (await res.json()) as Timeline;
  } catch (err) {
    console.warn("[Root] Lỗi fetch timeline:", err);
    return defaultTimeline;
  }
}

const calculateMetadata: CalculateMetadataFunction<VideoProps> = async ({
  props,
}) => {
  const project = props.project || DEFAULT_PROJECT;
  const timeline = props.timeline?.segments?.length
    ? props.timeline
    : await loadTimeline(project);
  const fps = timeline.fps || 30;
  const seconds = totalDurationSeconds(timeline);
  const durationInFrames = Math.max(1, Math.ceil(seconds * fps));

  return {
    durationInFrames,
    fps,
    width: 1080,
    height: 1920,
    props: {
      ...props,
      project,
      timeline,
    },
  };
};

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="ThreadsVideo"
        component={Video}
        durationInFrames={90}
        fps={30}
        width={1080}
        height={1920}
        defaultProps={{
          project: DEFAULT_PROJECT,
          timeline: defaultTimeline,
          anonymize: false,
        }}
        calculateMetadata={calculateMetadata}
      />
    </>
  );
};
