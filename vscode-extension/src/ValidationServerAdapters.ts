import axios from "axios";
import { spawn } from "node:child_process";
import { OutputChannel } from "vscode";
import { HttpClient, LaunchedProcess, Logger, ProcessLauncher } from "./ValidationServer";
import { logData } from "./utils";

// Thin production adapters behind the narrow interfaces of ValidationServer (ADR 0007): no logic lives here

export const axiosHttpClient: HttpClient = {
    async get(url, headers, timeoutMs) {
        // Every status resolves: ValidationServer reads the status, only a missing answer rejects
        const response = await axios.get(url, { headers, timeout: timeoutMs, validateStatus: () => true });
        return { status: response.status, data: response.data };
    },
    async put(url, headers, timeoutMs) {
        const response = await axios.put(url, undefined, { headers, timeout: timeoutMs, validateStatus: () => true });
        return { status: response.status, data: response.data };
    },
    async delete(url, headers, timeoutMs) {
        const response = await axios.delete(url, { headers, timeout: timeoutMs, validateStatus: () => true });
        return { status: response.status, data: response.data };
    },
    async post(url, body, headers) {
        const response = await axios.post(url, body, { headers, validateStatus: () => true });
        return { status: response.status, data: response.data };
    },
};

export const childProcessLauncher: ProcessLauncher = {
    spawn(command, args, env): LaunchedProcess {
        const child = spawn(command, args, { shell: true, env: { ...process.env, ...env } });
        return {
            onStdout: (cb) => child.stdout?.on("data", (data) => cb(data.toString())),
            onStderr: (cb) => child.stderr?.on("data", (data) => cb(data.toString())),
            onExit: (cb) => child.on("close", (code) => cb(code)),
            onError: (cb) => child.on("error", cb),
        };
    },
};

export function outputChannelLogger(channel: OutputChannel): Logger {
    return { log: (line) => logData(line, channel) };
}
