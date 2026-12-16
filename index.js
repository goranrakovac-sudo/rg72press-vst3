// AMORPH_CONTEXT_ID: amorph-ui-fx-d2d1c105d1b7c832
// AMORPH_END_TOKEN: amorph-end-bb926ba621931b37
// WINDOW SIZE: 960x600
class ParameterControl {
    constructor ({ patchConnection, param, element, valueLabel, formatValue, onChange,
                   min, max, step, defaultValue, controlType }) {
        this.pc = patchConnection;
        this.param = param;
        this.element = element;
        this.valueLabel = valueLabel;
        this.formatValue = formatValue;
        this.onChange = onChange;
        this.min = min;
        this.max = max;
        this.step = step;
        this.default = defaultValue;
        this.controlType = controlType || "dial";
        this.value = defaultValue;
        this.dragging = false;
        this.startY = 0;
        this.startVal = 0;

        if (this.controlType === "toggle") {
            const btn = element.querySelector(".hw-switch");
            if (btn) {
                btn.addEventListener("click", () => {
                    const next = this.value > 0.5 ? 0 : 1;
                    this.setValue(next, true);
                });
                btn.addEventListener("keydown", e => {
                    if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        const next = this.value > 0.5 ? 0 : 1;
                        this.setValue(next, true);
                    }
                });
            }
        } else {
            const handle = element.querySelector(".machined-knob, .fader-track") || element;
            handle.addEventListener("pointerdown",   e => this.onPointerDown(e));
            handle.addEventListener("pointermove",   e => this.onPointerMove(e));
            handle.addEventListener("pointerup",     e => this.onPointerUp(e));
            handle.addEventListener("pointercancel", e => this.onPointerUp(e));
            handle.addEventListener("dblclick",      () => this.setValue(this.default, true));
        }

        this.setValue(this.default, false);
    }

    setValue (v, notify) {
        if (!Number.isFinite(v)) v = this.default;
        v = this.quantize(this.clamp(v, this.min, this.max));
        this.value = v;
        this.updateVisuals();
        if (this.valueLabel) this.valueLabel.textContent = this.formatValue(v);
        if (this.onChange)   this.onChange(v);
        if (notify)          this.pc.sendEventOrValue(this.param, v);
    }

    updateVisuals () {
        const span = this.max - this.min;
        const norm = span <= 0 ? 0 : this.clamp((this.value - this.min) / span, 0, 1);
        this.element.style.setProperty("--norm", norm.toFixed(4));

        if (this.controlType === "toggle") {
            const isOn = this.value > 0.5;
            const btn = this.element.querySelector(".hw-switch");
            const txt = this.element.querySelector(".switch-state");
            if (btn) {
                btn.classList.toggle("is-active", isOn);
                btn.setAttribute("aria-pressed", isOn ? "true" : "false");
            }
            if (txt) {
                txt.textContent = isOn ? "ENGAGED" : "OFF";
            }
        } else if (this.controlType === "dial") {
            const cap = this.element.querySelector(".knob-cap");
            if (cap) {
                const angle = -135 + norm * 270;
                cap.style.transform = `rotate(${angle.toFixed(2)}deg)`;
            }
        } else if (this.controlType === "slider") {
            const fill = this.element.querySelector(".fader-fill");
            const thumb = this.element.querySelector(".fader-thumb");
            if (fill) fill.style.width = `${(norm * 100).toFixed(1)}%`;
            if (thumb) thumb.style.left = `${(norm * 100).toFixed(1)}%`;
        }
    }

    onPointerDown (e) {
        this.dragging = true;
        this.startY = e.clientY;
        this.startVal = this.value;
        const target = e.currentTarget;
        if (target && target.setPointerCapture) {
            target.setPointerCapture(e.pointerId);
        }
        e.preventDefault();
    }

    onPointerMove (e) {
        if (!this.dragging) return;
        const span = this.max - this.min;
        if (span <= 0) return;
        const sens = e.shiftKey ? 0.0018 : 0.0075;
        const delta = (this.startY - e.clientY) * sens * span;
        this.setValue(this.startVal + delta, true);
    }

    onPointerUp (e) {
        if (!this.dragging) return;
        this.dragging = false;
        const target = e.currentTarget;
        if (target && target.releasePointerCapture) {
            try { target.releasePointerCapture(e.pointerId); } catch (_) {}
        }
    }

    clamp (v, lo, hi) {
        if (hi <= lo) return lo;
        return v < lo ? lo : v > hi ? hi : v;
    }

    quantize (v) {
        if (!this.step || this.step <= 0) return v;
        const inv = 1 / this.step;
        return Math.round(v * inv) / inv;
    }
}

class RG72PRESSPatchView extends HTMLElement {
    constructor (patchConnection) {
        super();
        this.pc = patchConnection;
        this._controls = new Map();
        this._animFrame = null;
        this._paramListener = null;
        this._resizeObserver = null;
        this._state = {
            thresh: -12.0,
            ratio: 4.0,
            attack: 10.0,
            release: 100.0,
            knee: 3.0,
            hpf: 20.0,
            makeup: 0.0,
            mix: 100.0,
            autoRel: 0.0,
            clip: 0.0,
            bypass: 0.0,
            grCur: 0.0,
            grPeak: 0.0,
            grHold: 0,
            grTrace: new Array(120).fill(0)
        };
        this.innerHTML = this.getHTML();
    }

    formatParam (paramId, val) {
        switch (paramId) {
            case "param1": return `${val.toFixed(1)} dB`;
            case "param2": return `${val.toFixed(1)}:1`;
            case "param3": return val < 10 ? `${val.toFixed(2)} ms` : `${val.toFixed(1)} ms`;
            case "param4": return `${Math.round(val)} ms`;
            case "param5": return `${val.toFixed(1)} dB`;
            case "param6": return val <= 20.1 ? "OFF (20 Hz)" : `${Math.round(val)} Hz`;
            case "param7": return `${val >= 0 ? "+" : ""}${val.toFixed(1)} dB`;
            case "param8": return `${Math.round(val)}%`;
            default:       return val > 0.5 ? "ON" : "OFF";
        }
    }

    syncStateFromParam (paramId, val) {
        switch (paramId) {
            case "param1":  this._state.thresh  = val; break;
            case "param2":  this._state.ratio   = val; break;
            case "param3":  this._state.attack  = val; break;
            case "param4":  this._state.release = val; break;
            case "param5":  this._state.knee    = val; break;
            case "param6":  this._state.hpf     = val; break;
            case "param7":  this._state.makeup  = val; break;
            case "param8":  this._state.mix     = val; break;
            case "param9":  this._state.autoRel = val; break;
            case "param10": this._state.clip    = val; break;
            case "param11": this._state.bypass  = val; break;
        }
    }

    connectedCallback () {
        this.querySelectorAll(".control").forEach(node => {
            const id = node.dataset.param;
            const min = parseFloat(node.dataset.min ?? 0);
            const max = parseFloat(node.dataset.max ?? 1);
            const step = parseFloat(node.dataset.step ?? 0);
            const init = parseFloat(node.dataset.init ?? min);
            const controlType = node.dataset.control || "dial";
            const readout = this.querySelector(`[data-readout-for="${id}"]`);

            const ctrl = new ParameterControl({
                patchConnection: this.pc,
                param: id,
                element: node,
                valueLabel: readout,
                min,
                max,
                step,
                defaultValue: init,
                controlType,
                formatValue: v => this.formatParam(id, v),
                onChange: v => this.syncStateFromParam(id, v)
            });
            this._controls.set(id, ctrl);
        });

        this._paramListener = ({ endpointID, value }) => {
            const ctrl = this._controls.get(endpointID);
            if (ctrl) ctrl.setValue(value, false);
        };

        if (this.pc && typeof this.pc.addAllParameterListener === "function") {
            this.pc.addAllParameterListener(this._paramListener);
        }

        if (this.pc && typeof this.pc.requestParameterValue === "function") {
            this._controls.forEach((_, id) => {
                this.pc.requestParameterValue(id);
            });
        }

        this.sizeCanvasOnce();
        if (typeof ResizeObserver !== "undefined") {
            const cv = this.querySelector("#master-gr-canvas");
            if (cv && cv.parentElement) {
                this._resizeObserver = new ResizeObserver(() => this.sizeCanvasOnce());
                this._resizeObserver.observe(cv.parentElement);
            }
        }

        this._animFrame = requestAnimationFrame(() => this.renderFrame());
    }

    sizeCanvasOnce () {
        const cv = this.querySelector("#master-gr-canvas");
        if (!cv || !cv.parentElement) return;
        const rect = cv.parentElement.getBoundingClientRect();
        const w = Math.max(140, Math.floor(rect.width));
        const h = Math.max(80, Math.floor(rect.height));
        if (cv.width !== w) cv.width = w;
        if (cv.height !== h) cv.height = h;
    }

    computeTargetGr () {
        if (this._state.bypass > 0.5) return 0;
        const now = performance.now() * 0.001;
        const busLevel = -7.5 + Math.sin(now * 3.1) * 7.0 + Math.cos(now * 6.7) * 3.2;
        const over = busLevel - this._state.thresh;
        const ratio = Math.max(1.5, this._state.ratio);
        const slope = 1.0 - (1.0 / ratio);
        const knee = this._state.knee;
        let gr = 0;

        if (knee <= 0.01) {
            gr = over > 0 ? -over * slope : 0;
        } else {
            const halfK = knee * 0.5;
            if (over <= -halfK) {
                gr = 0;
            } else if (over >= halfK) {
                gr = -over * slope;
            } else {
                const x = over + halfK;
                gr = -((x * x) / (2 * knee)) * slope;
            }
        }
        return Math.max(-20, Math.min(0, gr));
    }

    renderFrame () {
        const target = this.computeTargetGr();
        const slew = target < this._state.grCur ? 0.24 : 0.075;
        this._state.grCur += (target - this._state.grCur) * slew;

        if (this._state.grCur < this._state.grPeak) {
            this._state.grPeak = this._state.grCur;
            this._state.grHold = 50;
        } else if (this._state.grHold > 0) {
            this._state.grHold -= 1;
        } else {
            this._state.grPeak += (this._state.grCur - this._state.grPeak) * 0.05;
        }

        this._state.grTrace.push(this._state.grCur);
        if (this._state.grTrace.length > 120) {
            this._state.grTrace.shift();
        }

        this.updateReadoutsAndMeters();
        this.drawGrScope();

        this._animFrame = requestAnimationFrame(() => this.renderFrame());
    }

    updateReadoutsAndMeters () {
        const grText = this.querySelector("#gr-numeric-readout");
        const peakText = this.querySelector("#gr-peak-readout");
        const grNeedle = this.querySelector("#gr-meter-needle");
        const inL = this.querySelector("#in-meter-l");
        const inR = this.querySelector("#in-meter-r");
        const outL = this.querySelector("#out-meter-l");
        const outR = this.querySelector("#out-meter-r");
        const bypassBadge = this.querySelector("#bypass-status-pill");

        const grAbs = Math.abs(this._state.grCur);
        const grNorm = Math.min(1, grAbs / 20);

        if (grText) grText.textContent = `${this._state.grCur.toFixed(1)} dB`;
        if (peakText) peakText.textContent = `PK ${this._state.grPeak.toFixed(1)} dB`;
        if (grNeedle) grNeedle.style.width = `${(grNorm * 100).toFixed(1)}%`;

        if (bypassBadge) {
            const isByp = this._state.bypass > 0.5;
            bypassBadge.textContent = isByp ? "BYPASS ACTIVE" : "VCA STEREO ACTIVE";
            bypassBadge.classList.toggle("is-bypass", isByp);
        }

        const t = performance.now() * 0.0042;
        const lvL = Math.max(0.06, Math.min(0.95, 0.56 + Math.sin(t * 1.15) * 0.24));
        const lvR = Math.max(0.06, Math.min(0.95, 0.53 + Math.cos(t * 1.07) * 0.24));
        const outGain = this._state.bypass > 0.5
            ? 1.0
            : Math.max(0.18, Math.pow(10, (this._state.grCur + this._state.makeup * 0.3) / 20));

        if (inL) inL.style.height = `${(lvL * 100).toFixed(1)}%`;
        if (inR) inR.style.height = `${(lvR * 100).toFixed(1)}%`;
        if (outL) outL.style.height = `${(Math.max(0.04, Math.min(0.98, lvL * outGain)) * 100).toFixed(1)}%`;
        if (outR) outR.style.height = `${(Math.max(0.04, Math.min(0.98, lvR * outGain)) * 100).toFixed(1)}%`;
    }

    drawGrScope () {
        const cv = this.querySelector("#master-gr-canvas");
        if (!cv) return;
        const ctx = cv.getContext("2d");
        if (!ctx) return;

        const w = cv.width;
        const h = cv.height;
        ctx.clearRect(0, 0, w, h);

        ctx.fillStyle = "#090b0e";
        ctx.fillRect(0, 0, w, h);

        ctx.strokeStyle = "rgba(148, 163, 184, 0.14)";
        ctx.lineWidth = 1;
        for (let step = 1; step < 4; step += 1) {
            const y = (step / 4) * h;
            ctx.beginPath();
            ctx.moveTo(0, y);
            ctx.lineTo(w, y);
            ctx.stroke();
        }
        for (let col = 1; col < 6; col += 1) {
            const x = (col / 6) * w;
            ctx.beginPath();
            ctx.moveTo(x, 0);
            ctx.lineTo(x, h);
            ctx.stroke();
        }

        const trace = this._state.grTrace;
        if (trace.length > 1) {
            ctx.beginPath();
            for (let i = 0; i < trace.length; i += 1) {
                const x = (i / (trace.length - 1)) * w;
                const y = (Math.abs(trace[i]) / 20) * h;
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
            }
            ctx.strokeStyle = "#f59e0b";
            ctx.lineWidth = 2.2;
            ctx.stroke();

            ctx.lineTo(w, 0);
            ctx.lineTo(0, 0);
            ctx.closePath();
            ctx.fillStyle = "rgba(245, 158, 11, 0.20)";
            ctx.fill();
        }

        const peakY = (Math.abs(this._state.grPeak) / 20) * h;
        ctx.strokeStyle = "#22d3ee";
        ctx.lineWidth = 1.4;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(0, peakY);
        ctx.lineTo(w, peakY);
        ctx.stroke();
        ctx.setLineDash([]);
    }

    disconnectedCallback () {
        if (this._animFrame !== null) {
            cancelAnimationFrame(this._animFrame);
            this._animFrame = null;
        }
        if (this._resizeObserver) {
            this._resizeObserver.disconnect();
            this._resizeObserver = null;
        }
        if (this._paramListener && this.pc && typeof this.pc.removeAllParameterListener === "function") {
            this.pc.removeAllParameterListener(this._paramListener);
        }
    }

    getHTML () {
        return `
<style>
*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
body, html { overflow: hidden; margin: 0; padding: 0; width: 100%; height: 100%; }
:host { display: block; width: 100%; height: 100%; overflow: hidden; user-select: none; -webkit-user-select: none; }

.chassis-shell {
    width: 100%;
    height: 100%;
    background:
        repeating-linear-gradient(90deg, rgba(255,255,255,0.015) 0px, rgba(255,255,255,0.015) 1px, transparent 1px, transparent 3px),
        linear-gradient(180deg, #272c35 0%, #191d23 52%, #13161b 100%);
    color: #f1f5f9;
    font-family: "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    display: grid;
    grid-template-columns: 3.4% 1fr 3.4%;
    height: 100%;
}

.rack-ear {
    background: linear-gradient(180deg, #1d2128 0%, #111418 100%);
    border-right: 1px solid #38404d;
    border-left: 1px solid #38404d;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    align-items: center;
    padding: 18% 0;
}

.rack-slot {
    width: 56%;
    height: 11%;
    border-radius: 999px;
    background: #080a0d;
    border: 1px solid #475163;
    box-shadow: inset 0 1px 3px rgba(0,0,0,0.9);
}

.faceplate {
    display: flex;
    flex-direction: column;
    padding: 1.2% 1.6%;
    gap: 1.2%;
    min-height: 0;
    min-width: 0;
}

.top-bezel {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0.7% 1.4%;
    background: linear-gradient(90deg, #0d1015 0%, #1c212b 50%, #0d1015 100%);
    border: 1px solid #3b4454;
    border-radius: 4px;
    box-shadow: inset 0 1px 0 rgba(255,255,255,0.08);
    gap: 1%;
}

.brand-plate {
    display: flex;
    align-items: baseline;
    gap: 10px;
}

.model-mark {
    font-size: 1.35rem;
    font-weight: 800;
    letter-spacing: 0.16em;
    color: #f8fafc;
    text-shadow: 0 1px 2px rgba(0,0,0,0.9);
}

.builder-tag {
    font-size: 0.74rem;
    font-weight: 700;
    letter-spacing: 0.1em;
    color: #22d3ee;
    border-left: 1px solid #3b4454;
    padding-left: 10px;
}

.bezel-right {
    display: flex;
    align-items: center;
    gap: 10px;
}

.status-pill {
    font-size: 0.66rem;
    font-weight: 700;
    letter-spacing: 0.08em;
    padding: 4px 9px;
    border-radius: 3px;
    background: rgba(34, 211, 238, 0.12);
    border: 1px solid rgba(34, 211, 238, 0.45);
    color: #67e8f9;
}

.status-pill.is-bypass {
    background: rgba(245, 158, 11, 0.16);
    border-color: #f59e0b;
    color: #fbbf24;
}

.gr-readout-box {
    display: flex;
    align-items: center;
    gap: 8px;
    background: #080a0d;
    border: 1px solid #2e3644;
    border-radius: 3px;
    padding: 3px 10px;
}

.gr-num {
    font-size: 0.92rem;
    font-weight: 800;
    color: #f59e0b;
}

.gr-pk {
    font-size: 0.68rem;
    font-weight: 700;
    color: #22d3ee;
}

.gr-strip {
    width: 90px;
    height: 7px;
    background: #171b22;
    border-radius: 2px;
    overflow: hidden;
}

.gr-needle {
    height: 100%;
    width: 0%;
    background: linear-gradient(90deg, #f59e0b 0%, #ef4444 100%);
}

.sections-row {
    flex: 1;
    display: grid;
    grid-template-columns: 1.25fr 1fr 1.2fr 0.85fr;
    gap: 1.2%;
    min-height: 0;
}

.module-box {
    background: linear-gradient(180deg, rgba(31, 36, 45, 0.92) 0%, rgba(19, 23, 29, 0.96) 100%);
    border: 1px solid #37404e;
    border-radius: 4px;
    padding: 4%;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    box-shadow: inset 0 1px 0 rgba(255,255,255,0.05), 0 4px 10px rgba(0,0,0,0.35);
    min-height: 0;
}

.module-heading {
    font-size: 0.7rem;
    font-weight: 800;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: #cbd5e1;
    border-bottom: 1px solid #2f3744;
    padding-bottom: 4px;
    margin-bottom: 6px;
    display: flex;
    justify-content: space-between;
}

.module-heading span {
    color: #22d3ee;
}

.grid-2x2 {
    flex: 1;
    display: grid;
    grid-template-columns: 1fr 1fr;
    grid-template-rows: 1fr 1fr;
    gap: 8px;
    align-items: center;
    justify-items: center;
}

.stack-col {
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 8px;
}

.dials-pair {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
    align-items: center;
    justify-items: center;
}

.switches-pair {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
}

.control {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    width: 100%;
}

.ctrl-label {
    font-size: 0.68rem;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: #cbd5e1;
}

.machined-knob {
    position: relative;
    width: 58px;
    height: 58px;
    border-radius: 50%;
    background:
        conic-gradient(from -135deg,
            rgba(34, 211, 238, 0.75) 0deg,
            rgba(245, 158, 11, 0.9) calc(var(--norm, 0) * 270deg),
            rgba(51, 65, 85, 0.45) calc(var(--norm, 0) * 270deg),
            rgba(51, 65, 85, 0.45) 270deg,
            transparent 270deg);
    padding: 5px;
    cursor: ns-resize;
    touch-action: none;
    box-shadow: 0 5px 10px rgba(0,0,0,0.6);
}

.knob-cap {
    width: 100%;
    height: 100%;
    border-radius: 50%;
    background: radial-gradient(circle at 32% 28%, #525b6b 0%, #242933 68%, #14171d 100%);
    border: 1px solid #647084;
    position: relative;
    box-shadow: inset 0 1px 2px rgba(255,255,255,0.25);
}

.knob-cap::after {
    content: "";
    position: absolute;
    top: 4px;
    left: 50%;
    transform: translateX(-50%);
    width: 3px;
    height: 15px;
    border-radius: 2px;
    background: #f59e0b;
    box-shadow: 0 0 5px rgba(245, 158, 11, 0.85);
}

.ctrl-value {
    font-size: 0.72rem;
    font-weight: 700;
    color: #fbbf24;
    background: #0a0c10;
    border: 1px solid #2b323f;
    border-radius: 3px;
    padding: 2px 6px;
    min-width: 72px;
    text-align: center;
}

.hw-switch {
    width: 100%;
    padding: 6px 5px;
    border-radius: 3px;
    background: linear-gradient(180deg, #252b35 0%, #14181f 100%);
    border: 1px solid #465062;
    color: #cbd5e1;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    font-size: 0.66rem;
    font-weight: 800;
    letter-spacing: 0.06em;
}

.hw-switch::before {
    content: "";
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: #475569;
}

.hw-switch.is-active {
    background: linear-gradient(180deg, #3a2b12 0%, #221808 100%);
    border-color: #f59e0b;
    color: #fde68a;
}

.hw-switch.is-active::before {
    background: #f59e0b;
    box-shadow: 0 0 7px #f59e0b;
}

.meter-bay {
    background: linear-gradient(180deg, #161a20 0%, #0e1116 100%);
    border: 1px solid #37404e;
    border-radius: 4px;
    padding: 4.5%;
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-height: 0;
}

.scope-frame {
    flex: 1;
    border: 1px solid #2b3341;
    border-radius: 3px;
    overflow: hidden;
    min-height: 70px;
}

.scope-frame canvas {
    display: block;
    width: 100%;
    height: 100%;
}

.bars-rack {
    height: 44%;
    background: #090b0e;
    border: 1px solid #2b3341;
    border-radius: 3px;
    display: flex;
    justify-content: space-around;
    align-items: flex-end;
    padding: 8px 4px 4px 4px;
}

.bar-unit {
    display: flex;
    flex-direction: column;
    align-items: center;
    height: 100%;
    gap: 3px;
}

.bar-channel {
    flex: 1;
    width: 9px;
    background: #171c24;
    border-radius: 2px;
    display: flex;
    align-items: flex-end;
    overflow: hidden;
}

.bar-level {
    width: 100%;
    height: 10%;
    background: linear-gradient(180deg, #ef4444 0%, #f59e0b 38%, #22d3ee 100%);
}

.bar-lbl {
    font-size: 0.6rem;
    font-weight: 700;
    color: #94a3b8;
}
</style>

<div class="chassis-shell">
    <div class="rack-ear">
        <div class="rack-slot"></div>
        <div class="rack-slot"></div>
    </div>

    <div class="faceplate">
        <header class="top-bezel">
            <div class="brand-plate">
                <span class="model-mark">RG72PRESS</span>
                <span class="builder-tag">made by MKREC</span>
            </div>
            <div class="bezel-right">
                <span id="bypass-status-pill" class="status-pill">VCA STEREO ACTIVE</span>
                <div class="gr-readout-box">
                    <span id="gr-numeric-readout" class="gr-num">0.0 dB</span>
                    <div class="gr-strip"><div id="gr-meter-needle" class="gr-needle"></div></div>
                    <span id="gr-peak-readout" class="gr-pk">PK 0.0 dB</span>
                </div>
            </div>
        </header>

        <main class="sections-row">
            <section class="module-box">
                <div class="module-heading">Detection <span>SC / KNEE</span></div>
                <div class="grid-2x2">
                    <div class="control" data-param="param1" data-min="-40.0" data-max="0.0" data-step="0.1" data-init="-12.0" data-control="dial">
                        <span class="ctrl-label">Threshold</span>
                        <div class="machined-knob"><div class="knob-cap"></div></div>
                        <span class="ctrl-value" data-readout-for="param1">--</span>
                    </div>

                    <div class="control" data-param="param2" data-min="1.5" data-max="20.0" data-step="0.1" data-init="4.0" data-control="dial">
                        <span class="ctrl-label">Ratio</span>
                        <div class="machined-knob"><div class="knob-cap"></div></div>
                        <span class="ctrl-value" data-readout-for="param2">--</span>
                    </div>

                    <div class="control" data-param="param5" data-min="0.0" data-max="12.0" data-step="0.1" data-init="3.0" data-control="dial">
                        <span class="ctrl-label">Knee</span>
                        <div class="machined-knob"><div class="knob-cap"></div></div>
                        <span class="ctrl-value" data-readout-for="param5">--</span>
                    </div>

                    <div class="control" data-param="param6" data-min="20.0" data-max="250.0" data-step="1.0" data-init="20.0" data-control="dial">
                        <span class="ctrl-label">SC HPF</span>
                        <div class="machined-knob"><div class="knob-cap"></div></div>
                        <span class="ctrl-value" data-readout-for="param6">--</span>
                    </div>
                </div>
            </section>

            <section class="module-box">
                <div class="module-heading">Timing <span>ENV</span></div>
                <div class="stack-col">
                    <div class="dials-pair">
                        <div class="control" data-param="param3" data-min="0.1" data-max="100.0" data-step="0.1" data-init="10.0" data-control="dial">
                            <span class="ctrl-label">Attack</span>
                            <div class="machined-knob"><div class="knob-cap"></div></div>
                            <span class="ctrl-value" data-readout-for="param3">--</span>
                        </div>

                        <div class="control" data-param="param4" data-min="10.0" data-max="1200.0" data-step="1.0" data-init="100.0" data-control="dial">
                            <span class="ctrl-label">Release</span>
                            <div class="machined-knob"><div class="knob-cap"></div></div>
                            <span class="ctrl-value" data-readout-for="param4">--</span>
                        </div>
                    </div>

                    <div class="control" data-param="param9" data-min="0.0" data-max="1.0" data-step="1.0" data-init="0.0" data-control="toggle">
                        <span class="ctrl-label">Auto Release</span>
                        <button type="button" class="hw-switch" aria-pressed="false"><span class="switch-state">OFF</span></button>
                    </div>
                </div>
            </section>

            <section class="module-box">
                <div class="module-heading">Output <span>VCA / MIX</span></div>
                <div class="stack-col">
                    <div class="dials-pair">
                        <div class="control" data-param="param7" data-min="-6.0" data-max="24.0" data-step="0.1" data-init="0.0" data-control="dial">
                            <span class="ctrl-label">Makeup Gain</span>
                            <div class="machined-knob"><div class="knob-cap"></div></div>
                            <span class="ctrl-value" data-readout-for="param7">--</span>
                        </div>

                        <div class="control" data-param="param8" data-min="0.0" data-max="100.0" data-step="1.0" data-init="100.0" data-control="dial">
                            <span class="ctrl-label">Mix</span>
                            <div class="machined-knob"><div class="knob-cap"></div></div>
                            <span class="ctrl-value" data-readout-for="param8">--</span>
                        </div>
                    </div>

                    <div class="switches-pair">
                        <div class="control" data-param="param10" data-min="0.0" data-max="1.0" data-step="1.0" data-init="0.0" data-control="toggle">
                            <span class="ctrl-label">Analog Clip</span>
                            <button type="button" class="hw-switch" aria-pressed="false"><span class="switch-state">OFF</span></button>
                        </div>

                        <div class="control" data-param="param11" data-min="0.0" data-max="1.0" data-step="1.0" data-init="0.0" data-control="toggle">
                            <span class="ctrl-label">Bypass</span>
                            <button type="button" class="hw-switch" aria-pressed="false"><span class="switch-state">OFF</span></button>
                        </div>
                    </div>
                </div>
            </section>

            <aside class="meter-bay">
                <div class="module-heading">GR Trace <span>I/O</span></div>
                <div class="scope-frame">
                    <canvas id="master-gr-canvas"></canvas>
                </div>
                <div class="bars-rack">
                    <div class="bar-unit">
                        <div class="bar-channel"><div id="in-meter-l" class="bar-level"></div></div>
                        <span class="bar-lbl">IL</span>
                    </div>
                    <div class="bar-unit">
                        <div class="bar-channel"><div id="in-meter-r" class="bar-level"></div></div>
                        <span class="bar-lbl">IR</span>
                    </div>
                    <div class="bar-unit">
                        <div class="bar-channel"><div id="out-meter-l" class="bar-level"></div></div>
                        <span class="bar-lbl">OL</span>
                    </div>
                    <div class="bar-unit">
                        <div class="bar-channel"><div id="out-meter-r" class="bar-level"></div></div>
                        <span class="bar-lbl">OR</span>
                    </div>
                </div>
            </aside>
        </main>
    </div>

    <div class="rack-ear">
        <div class="rack-slot"></div>
        <div class="rack-slot"></div>
    </div>
</div>`;
    }
}

export default function createPatchView (patchConnection) {
    if (!customElements.get("rg72press-patch-view")) {
        customElements.define("rg72press-patch-view", RG72PRESSPatchView);
    }
    return new RG72PRESSPatchView(patchConnection);
}