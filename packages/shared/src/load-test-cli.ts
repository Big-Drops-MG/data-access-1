import {
  checkMailpitCanary,
  createBullmqLoadQueueObserver,
  readLoadTestConfig,
  runLoadTest,
  runLoadTestPreflight,
} from "./load-test.js"

const config = readLoadTestConfig(process.env, process.argv.slice(2))

const deps = {
  fetch: globalThis.fetch,
  createQueueObserver: createBullmqLoadQueueObserver,
  checkMailpitCanary: async (input: {
    mailpitUrl: string
    runId: string
    to: string
  }) => checkMailpitCanary({ ...input, fetchImpl: globalThis.fetch }),
}

try {
  if (config.preflightOnly) {
    const result = await runLoadTestPreflight(config, deps)
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  } else {
    const result = await runLoadTest(config, deps)
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
    if (!result.ok) {
      process.exitCode = 1
    }
  }
} catch (error) {
  const message = error instanceof Error ? error.message : String(error)
  process.stderr.write(`${message}\n`)
  process.exitCode = 1
}
