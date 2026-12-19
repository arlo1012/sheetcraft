"use strict";
(() => {
  const script = document.currentScript;
  const version = Number(script.dataset.version);
  const limit = Number(script.dataset.limit);
  const allowed = script.dataset.metrics.split(",");
  const documentToken = script.nonce;
  const parentOrigin = script.dataset.parentOrigin;

  function exact(value, fields) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    return (
      Object.keys(value).length === fields.length &&
      fields.every((field) => Object.hasOwn(value, field))
    );
  }

  function init(event) {
    if (event.source !== parent || event.origin !== parentOrigin) return;
    const message = event.data;
    if (
      !exact(message, ["type", "protocolVersion"]) ||
      message.type !== "selection-plugin:init" ||
      event.ports.length !== 1
    )
      return;
    removeEventListener("message", init);
    const port = event.ports[0];
    if (message.protocolVersion !== version) {
      port.postMessage({
        type: "selection-plugin:unsupported",
        protocolVersion: version,
        documentToken,
      });
      return;
    }

    port.onmessage = (event) => {
      port.onmessage = null;
      const request = event.data;
      const invalid = () =>
        port.postMessage({ type: "selection-plugin:invalid", protocolVersion: version });
      if (event.ports.length) {
        for (const unexpected of event.ports) unexpected.close();
        return invalid();
      }
      if (
        !request ||
        typeof request !== "object" ||
        request.protocolVersion !== version ||
        typeof request.requestId !== "string" ||
        !/^[a-f0-9]{32}$/.test(request.requestId)
      ) {
        return invalid();
      }
      if (request.type === "selection-plugin:preview") {
        if (
          !exact(request, ["type", "protocolVersion", "requestId", "program"]) ||
          !exact(request.program, ["kind"]) ||
          request.program.kind !== "truncate"
        )
          return invalid();
        port.postMessage({
          type: "selection-plugin:result",
          protocolVersion: version,
          requestId: request.requestId,
          result: { kind: "truncate" },
        });
        return;
      }
      if (
        !exact(request, ["type", "protocolVersion", "requestId", "metrics", "values"]) ||
        request.type !== "selection-plugin:run" ||
        !Array.isArray(request.metrics) ||
        request.metrics.length === 0 ||
        request.metrics.length > allowed.length ||
        new Set(request.metrics).size !== request.metrics.length ||
        !Array.from(request.metrics).every((metric) => allowed.includes(metric)) ||
        !Array.isArray(request.values) ||
        request.values.length > limit ||
        !Array.from(request.values).every(
          (value) => typeof value === "number" && Number.isFinite(value),
        )
      ) {
        return invalid();
      }

      const count = request.values.length;
      let sum = 0;
      let min = null;
      let max = null;
      for (const value of request.values) {
        sum += value;
        min = min === null ? value : Math.min(min, value);
        max = max === null ? value : Math.max(max, value);
      }
      const result = { count, sum, min, max, mean: count === 0 ? null : sum / count };
      if (
        request.metrics.some(
          (metric) => result[metric] !== null && !Number.isFinite(result[metric]),
        )
      ) {
        port.postMessage({
          type: "selection-plugin:overflow",
          protocolVersion: version,
          requestId: request.requestId,
        });
        return;
      }
      port.postMessage({
        type: "selection-plugin:result",
        protocolVersion: version,
        requestId: request.requestId,
        result: Object.fromEntries(request.metrics.map((metric) => [metric, result[metric]])),
      });
    };
    port.postMessage({ type: "selection-plugin:ready", protocolVersion: version, documentToken });
  }

  addEventListener("message", init);
})();
