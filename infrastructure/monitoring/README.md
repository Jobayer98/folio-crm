# Monitoring

Prometheus configuration and alert rules for the metrics of the API and the worker. What is measured and why: [observability standard](../../docs/standards/observability.md).

- The API serves `/metrics` on `METRICS_PORT` (9464), the worker on its health port (3002). Neither is published or known to Caddy.
- `alerts.yml` holds the rules, `alerts.test.yml` a staged case for each.
- Not deployed yet: where Prometheus runs, and who is told, is decided with hosting (D08). The disk, certificate and backup rules need the host's exporter and the backup job, which come with the production release (M10).

Check the rules after any change, from the repository root:

```sh
docker run --rm -v "$PWD/infrastructure/monitoring:/m:ro" -w /m --entrypoint promtool prom/prometheus:v3.5.0 test rules alerts.test.yml
```
