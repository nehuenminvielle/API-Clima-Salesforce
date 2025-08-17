import { LightningElement, api } from 'lwc';
import getHourly from '@salesforce/apex/WeatherService.getHourly';
import CHART from '@salesforce/resourceUrl/ChartJS';
import { loadScript } from 'lightning/platformResourceLoader';

export default class WeatherDisplay extends LightningElement {
    @api latitude = -34.6037;
    @api longitude = -58.3816;
    @api units = 'metric';      // 'metric' | 'imperial'

    weatherData;
    hourlyData = [];            // lista completa
    error;
    loading = true;
    lastUpdated;

    chart;                      // instancia de Chart.js
    _chartJsLoaded = false;
    _renderTries = 0;

    // Métricas
    get unitSymbol() { return this.units === 'imperial' ? 'F' : 'C'; }
    currentTemp = '--';
    currentHumidity = '--';
    maxPrecip = '--';

    get isMetricVariantC() { return this.units === 'metric' ? 'brand' : 'neutral'; }
    get isMetricVariantF() { return this.units === 'imperial' ? 'brand' : 'neutral'; }

    // Solo próximas 24 horas
    get hourlyData24() { return this.hourlyData.slice(0, 24); }
    get rangeLabel() { return 'Próximas 24 horas'; }
    get noPoints() { return !this.hourlyData24 || this.hourlyData24.length === 0; }

    connectedCallback() {
        const saved = window.localStorage.getItem('wx_units');
        if (saved === 'imperial' || saved === 'metric') this.units = saved;
    }

    renderedCallback() {
        if (this._chartJsLoaded) return;
        this._chartJsLoaded = true;

        // Static Resource: archivo JS suelto
        loadScript(this, CHART)
            .then(() => {
                // eslint-disable-next-line no-undef
                if (typeof Chart === 'undefined') throw new Error('Chart no está disponible');
                this.fetchData();
            })
            .catch(e => {
                this.error = e?.message || 'No se pudo cargar Chart.js';
                this.loading = false;
            });
    }

    setMetric = () => {
        if (this.units === 'metric') return;
        this.units = 'metric';
        window.localStorage.setItem('wx_units', 'metric');
        this._destroyChart();
        this.fetchData(true);
    }
    setImperial = () => {
        if (this.units === 'imperial') return;
        this.units = 'imperial';
        window.localStorage.setItem('wx_units', 'imperial');
        this._destroyChart();
        this.fetchData(true);
    }

    fetchData() {
        this.loading = true; this.error = null;
        const lat = this.latitude ?? -34.6037;
        const lon = this.longitude ?? -58.3816;

        getHourly({ lat, lon, units: this.units })
            .then(dto => {
                this.lastUpdated = new Date().toISOString();
                this.weatherData = dto;

                // Normalizar datos (lista completa)
                const hourly = (dto?.hourly ?? []);
                this.hourlyData = hourly.map(p => {
                    const d = new Date(p.timestampIso);
                    const timeLabel = new Intl.DateTimeFormat('es-AR', { hour: '2-digit', minute: '2-digit' }).format(d);
                    return {
                        time: p.timestampIso,
                        timeLabel,
                        temperature: Math.round(Number(p.temperature)),
                        humidity: Math.round(Number(p.humidity)),
                        precip: Math.round(Number(p.precip))
                    };
                });

                // KPIs header
                if (this.hourlyData.length) {
                    this.currentTemp = this.hourlyData[0].temperature;
                    this.currentHumidity = this.hourlyData[0].humidity;
                    this.maxPrecip = this.hourlyData.reduce((m, x) => Math.max(m, x.precip), 0);
                } else {
                    this.currentTemp = this.currentHumidity = this.maxPrecip = '--';
                }

                this.loading = false;

                // Programar el render del gráfico (canvas ya está en el DOM)
                this._scheduleRender();
            })
            .catch(e => {
                this.loading = false;
                this.error = e?.body?.message || e?.message || 'Error obteniendo clima';
            });
    }

    _scheduleRender() {
        // si no hay puntos, destruimos el chart y salimos
        if (this.noPoints) { this._destroyChart(); return; }

        // esperar al próximo frame para asegurarnos que el canvas midió altura
        const tryRender = () => this.renderChart(this.hourlyData24);
        if ('requestAnimationFrame' in window) {
            requestAnimationFrame(tryRender);
        } else {
            setTimeout(tryRender, 0);
        }
    }

    _destroyChart() {
        if (this.chart) {
            this.chart.destroy();
            this.chart = null;
        }
    }

    renderChart(points) {
        // Canvas siempre presente en el DOM
        const canvas = this.template.querySelector('canvas.chart');
        if (!canvas) {
            // reintenta un par de veces por seguridad en LWC rendering
            if (this._renderTries++ < 5) {
                setTimeout(() => this.renderChart(points), 0);
            }
            return;
        }
        this._renderTries = 0;

        if (!points?.length) { this._destroyChart(); return; }

        const labels = points.map(p => p.timeLabel);
        const temps  = points.map(p => p.temperature);
        const precip = points.map(p => p.precip);

        // Gradiente para área de temperatura
        const ctx = canvas.getContext('2d');
        const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
        grad.addColorStop(0,   'rgba(33,150,243,0.35)');
        grad.addColorStop(0.7, 'rgba(33,150,243,0.10)');
        grad.addColorStop(1,   'rgba(33,150,243,0.00)');

        // Padding dinámico de temperatura
        const minT = Math.min(...temps);
        const maxT = Math.max(...temps);
        const pad  = Math.max(2, Math.round((maxT - minT) * 0.15));
        const suggestedMin = minT - pad;
        const suggestedMax = maxT + pad;

        this._destroyChart();

        // eslint-disable-next-line no-undef
        this.chart = new Chart(ctx, {
            data: {
                labels,
                datasets: [
                    {
                        type: 'line',
                        label: `Temp (°${this.unitSymbol})`,
                        data: temps,
                        tension: 0.35,
                        borderWidth: 2,
                        pointRadius: 2,
                        pointHoverRadius: 4,
                        fill: true,
                        backgroundColor: grad,
                        borderColor: 'rgba(33,150,243,1)',
                        yAxisID: 'yTemp',
                        order: 1
                    },
                    {
                        type: 'bar',
                        label: 'Prob. Lluvia (%)',
                        data: precip,
                        borderWidth: 0,
                        borderRadius: 4,
                        yAxisID: 'yPrecip',
                        order: 2,
                        barPercentage: 0.6,
                        categoryPercentage: 0.8,
                        backgroundColor: 'rgba(76,175,80,0.35)'
                    }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                layout: { padding: { top: 6, right: 8, bottom: 0, left: 0 } },
                animation: { duration: 300 },
                plugins: {
                    legend: { display: true },
                    tooltip: {
                        mode: 'index',
                        intersect: false,
                        callbacks: {
                            label: (ctx) => {
                                const v = ctx.parsed.y;
                                if (ctx.dataset.type === 'line') {
                                    return `Temp: ${v}°${this.unitSymbol}`;
                                }
                                return `Lluvia: ${v}%`;
                            }
                        }
                    },
                    title: { display: true, text: this.rangeLabel }
                },
                interaction: { mode: 'index', intersect: false },
                scales: {
                    x: {
                        ticks: { callback: (val, idx) => (idx % 2 === 0 ? labels[idx] : '') },
                        grid: { display: false }
                    },
                    yTemp: {
                        type: 'linear',
                        position: 'left',
                        title: { display: true, text: `Temp (°${this.unitSymbol})` },
                        suggestedMin,
                        suggestedMax,
                        grid: { drawOnChartArea: false }
                    },
                    yPrecip: {
                        type: 'linear',
                        position: 'right',
                        min: 0, max: 100,
                        title: { display: true, text: 'Lluvia (%)' },
                        grid: { color: 'rgba(0,0,0,0.06)' },
                        ticks: { stepSize: 20 }
                    }
                }
            }
        });
    }
}
