"use client";

import dynamic from "next/dynamic";

const LabClient = dynamic(() => import("@/views/MysticCamLab"), { ssr: false });
export default LabClient;
