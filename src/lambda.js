// AWS Lambda entry point. For a regular server, use src/server.js instead.
const serverless = require("serverless-http");
const app = require("./app");

module.exports.handler = serverless(app, {
  binary: ["multipart/form-data", "image/*"],
});
