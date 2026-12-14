"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.CommandExecutionError = void 0;
class CommandExecutionError extends Error {
    constructor(message, status = 400, code, data) {
        super(message);
        this.status = status;
        this.code = code;
        this.data = data;
        this.name = "CommandExecutionError";
    }
}
exports.CommandExecutionError = CommandExecutionError;
