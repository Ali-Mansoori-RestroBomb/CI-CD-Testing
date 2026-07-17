set -e
PY=.venv/bin/python
echo "=== TRAIN $(date +%H:%M:%S) ==="
$PY train.py --config config.yaml --out runs/suno_chotu
echo "=== EVAL $(date +%H:%M:%S) ==="
$PY eval.py --config config.yaml --run runs/suno_chotu
echo "=== EXPORT $(date +%H:%M:%S) ==="
$PY export_onnx.py --config config.yaml --run runs/suno_chotu --e2e --out ../../client/public/wake/suno_chotu.onnx
echo "=== DONE $(date +%H:%M:%S) ==="
