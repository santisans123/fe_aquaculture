// pages/predict/[poolsId].tsx - Updated with TensorFlow.js LSTM and Fuzzy Logic
import React, { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/router';
import { Button, Spin, Alert, Progress } from 'antd';
import dayjs, { Dayjs } from 'dayjs';
import { classifyFuzzy } from '../../../utils/Fuzzy';
import ChartAcidisity from '../../../components/Chart/ChartAcidicity';
import ChartOxygen from '../../../components/Chart/ChartOxygen';
import ChartTemperature from '../../../components/Chart/ChartTemperature';
import ChartSalinity from '../../../components/Chart/ChartSalinity';
import Link from 'next/link';
import ArrowLeftOutlined from '@ant-design/icons/lib/icons/ArrowLeftOutlined';

interface Data {
	actual: {
		acidity: number[];
		oxygen: number[];
		salinity: number[];
		temperature: number[];
	};
	predicted: {
		acidity: number[];
		oxygen: number[];
		salinity: number[];
		temperature: number[];
	};
	quality: {
		acidity: {
			category: string;
			description: string;
		};
		oxygen: {
			category: string;
			description: string;
		};
		salinity: {
			category: string;
			description: string;
		};
		temperature: {
			category: string;
			description: string;
		};
	};
	forecastDates: string[];
	warnings: PredictionWarning[];
}

type MetricKey = 'acidity' | 'oxygen' | 'salinity' | 'temperature';

interface PredictionIssue {
	parameter: string;
	value: number;
	unit: string;
	category: string;
	message: string;
	limitText: string;
	severity: 'warning' | 'danger';
}

interface PredictionWarning {
	date: string;
	dayLabel: string;
	monthLabel: string;
	issues: PredictionIssue[];
}

const seqLen = 3; // sequence length for LSTM
const epochs = 10;
const xgbStumps = [
	{ feature: 0, threshold: 20, left: -0.18, right: 0.12 },
	{ feature: 1, threshold: 25, left: -0.14, right: 0.14 },
	{ feature: 2, threshold: 5, left: 0.1, right: -0.1 },
	{ feature: 3, threshold: 0, left: -0.08, right: 0.08 },
	{ feature: 4, threshold: 0, left: -0.12, right: 0.12 },
	{ feature: 4, threshold: 0.5, left: -0.08, right: 0.16 },
];
const metricKeys: MetricKey[] = ['acidity', 'temperature', 'salinity', 'oxygen'];
const dayNames = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const monthNames = [
	'Januari',
	'Februari',
	'Maret',
	'April',
	'Mei',
	'Juni',
	'Juli',
	'Agustus',
	'September',
	'Oktober',
	'November',
	'Desember',
];
const metricLimits: Record<
	MetricKey,
	{
		label: string;
		unit: string;
		min?: number;
		max?: number;
		lowMessage: string;
		highMessage: string;
	}
> = {
	acidity: {
		label: 'pH',
		unit: '',
		min: 7.5,
		max: 8.5,
		lowMessage: 'pH diprediksi terlalu rendah',
		highMessage: 'pH diprediksi terlalu tinggi',
	},
	temperature: {
		label: 'Suhu',
		unit: '°C',
		min: 28,
		max: 32,
		lowMessage: 'Suhu diprediksi terlalu rendah',
		highMessage: 'Suhu diprediksi terlalu tinggi',
	},
	salinity: {
		label: 'Salinitas',
		unit: 'ppt',
		min: 15,
		max: 25,
		lowMessage: 'Salinitas diprediksi terlalu rendah',
		highMessage: 'Salinitas diprediksi terlalu tinggi',
	},
	oxygen: {
		label: 'Oksigen',
		unit: 'mg/L',
		min: 4,
		lowMessage: 'Oksigen terlarut diprediksi terlalu rendah',
		highMessage: 'Oksigen terlarut diprediksi terlalu tinggi',
	},
};

function normalize(series: number[]) {
	const min = Math.min(...series);
	const max = Math.max(...series);
	const denom = max - min || 1;
	const scaled = series.map((v) => (v - min) / denom);
	return { scaled, min, max };
}

function denormalize(val: number, min: number, max: number) {
	return val * (max - min) + min;
}

function createSequences(series: number[], len: number) {
	const xs: number[][] = [];
	const ys: number[] = [];
	for (let i = 0; i + len < series.length; i++) {
		xs.push(series.slice(i, i + len));
		ys.push(series[i + len]);
	}
	return { xs, ys };
}

function xgbPredict(features: number[]) {
	let score = 0;
	for (const stump of xgbStumps) {
		score += features[stump.feature] <= stump.threshold ? stump.left : stump.right;
	}
	return score;
}

function formatDuration(ms: number) {
	if (!Number.isFinite(ms)) return '-';
	if (ms < 1000) return `${Math.round(ms)} ms`;
	return `${(ms / 1000).toFixed(2)} s`;
}

function getMonthRange(range: [Dayjs, Dayjs]) {
	const from = range[0].startOf('month');
	const to = range[1].endOf('month');
	return { from, to };
}

function parseRecordDate(record: any) {
	const candidates = [
		record?.createdAt,
		record?.updatedAt,
		record?.date,
		record?.tanggal,
		record?.waktu,
		record?.time,
		record?.created_at,
		record?.updated_at,
	];
	for (const candidate of candidates) {
		const parsed = dayjs(candidate);
		if (parsed.isValid()) return parsed;
	}
	return null;
}

function formatForecastDate(date: string) {
	const parsed = dayjs(date);
	if (!parsed.isValid()) return date;
	return `${dayNames[parsed.day()]}, ${parsed.date()} ${monthNames[parsed.month()]} ${parsed.year()}`;
}

function getCompactForecastDate(date: string) {
	const parsed = dayjs(date);
	if (!parsed.isValid()) return date;
	return parsed.format('DD/MM/YYYY');
}

function getForecastDates(records: any[], total: number, fallbackLastDate?: Dayjs | null) {
	const timestamps = records
		.map((record: any) => parseRecordDate(record))
		.filter((date: Dayjs | null): date is Dayjs => Boolean(date))
		.map((date: Dayjs) => date.valueOf())
		.sort((a: number, b: number) => a - b);
	const latestRecordDate = timestamps.length > 0 ? dayjs(timestamps[timestamps.length - 1]) : null;
	const lastRecordDate =
		fallbackLastDate && fallbackLastDate.isValid() && (!latestRecordDate || fallbackLastDate.isAfter(latestRecordDate))
			? fallbackLastDate
			: latestRecordDate || dayjs();
	const diffs = timestamps
		.slice(1)
		.map((timestamp: number, index: number) => timestamp - timestamps[index])
		.filter((diff: number) => diff > 0);
	const sortedDiffs = diffs.slice().sort((a: number, b: number) => a - b);
	const medianDiff = sortedDiffs.length
		? sortedDiffs[Math.floor(sortedDiffs.length / 2)]
		: 24 * 60 * 60 * 1000;
	const intervalDays = Math.max(1, Math.round(medianDiff / (24 * 60 * 60 * 1000)));

	return Array.from({ length: total }, (_, index) =>
		lastRecordDate.add(intervalDays * (index + 1), 'day').format('YYYY-MM-DD')
	);
}

function getPredictionIssue(
	metric: MetricKey,
	value: number,
	category: string
): PredictionIssue | null {
	const limit = metricLimits[metric];
	const normalizedCategory = category.toLowerCase();
	let message = '';
	let severity: PredictionIssue['severity'] = normalizedCategory.includes('very bad') ? 'danger' : 'warning';

	if (typeof limit.min === 'number' && value < limit.min) {
		message = limit.lowMessage;
		severity = 'danger';
	} else if (typeof limit.max === 'number' && value > limit.max) {
		message = limit.highMessage;
		severity = 'danger';
	} else if (normalizedCategory.includes('bad')) {
		message = 'Pola prediksi menyimpang dari data historis';
	}

	if (!message) return null;
	const unit = limit.unit ? ` ${limit.unit}` : '';
	const limitText =
		typeof limit.min === 'number' && typeof limit.max === 'number'
			? `${limit.min}${unit} - ${limit.max}${unit}`
			: typeof limit.min === 'number'
			? `minimal ${limit.min}${unit}`
			: typeof limit.max === 'number'
			? `maksimal ${limit.max}${unit}`
			: '-';

	return {
		parameter: limit.label,
		value,
		unit: limit.unit,
		category,
		message,
		limitText,
		severity,
	};
}

function buildPredictionWarnings(
	forecastDates: string[],
	predicted: Data['predicted'],
	actual: Data['actual']
) {
	return forecastDates
		.map((date: string, index: number) => {
			const issues = metricKeys
				.map((metric: MetricKey) => {
					const value = predicted[metric][index];
					if (!Number.isFinite(value)) return null;
					const fuzzy = classifyFuzzy(value, actual[metric]);
					return getPredictionIssue(metric, value, fuzzy.label);
				})
				.filter((issue): issue is PredictionIssue => Boolean(issue));
			const parsed = dayjs(date);

			return {
				date,
				dayLabel: parsed.isValid() ? dayNames[parsed.day()] : '-',
				monthLabel: parsed.isValid() ? monthNames[parsed.month()] : '-',
				issues,
			};
		})
		.filter((warning: PredictionWarning) => warning.issues.length > 0);
}

function DashboardPrediction() {
	const router = useRouter();
	const { pool_id } = router.query;
	const [range, setRange] = useState<[Dayjs, Dayjs] | null>(null);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [data, setData] = useState<Data | null>(null);
	const [processMs, setProcessMs] = useState<number | null>(null);
	const [cachedRecords, setCachedRecords] = useState<any[] | null>(null);
	const [progressPercent, setProgressPercent] = useState(0);
	const [progressLabel, setProgressLabel] = useState('');
	const [etaMs, setEtaMs] = useState<number | null>(null);

	useEffect(() => {
		if (typeof window === 'undefined' || !pool_id) return;
		const raw = sessionStorage.getItem('prediction_cache');
		if (!raw) return;
		try {
			const parsed = JSON.parse(raw);
			if (parsed?.poolId !== pool_id) return;
			setCachedRecords(Array.isArray(parsed.records) ? parsed.records : []);
			if (parsed.startDate && parsed.endDate) {
				setRange([dayjs(parsed.startDate), dayjs(parsed.endDate)]);
			}
		} catch (_err) {
			setCachedRecords([]);
		}
	}, [pool_id]);

	useEffect(() => {
		if (!cachedRecords || cachedRecords.length === 0) return;
		if (loading) return;
		runPrediction();
	}, [cachedRecords]);

	const cachedRangeLabel = useMemo(() => {
		if (!range) return '-';
		return `${range[0].format('MMM YYYY')} - ${range[1].format('MMM YYYY')}`;
	}, [range]);

	async function runPrediction() {
		if (!pool_id) return;
		if (!cachedRecords || cachedRecords.length === 0) {
			setError('Data is not available yet. Open prediction from the monitoring page to load data.');
			return;
		}

		setLoading(true);
		setError(null);
		setData(null);
		setProcessMs(null);
		setProgressPercent(0);
		setProgressLabel('');
		setEtaMs(null);

		try {
			const startTime = performance.now();
			const filtered = range
				? cachedRecords.filter((record: any) => {
						const { from, to } = getMonthRange(range);
						const recordDate = parseRecordDate(record);
						return recordDate && !recordDate.isBefore(from) && !recordDate.isAfter(to);
				  })
				: cachedRecords.slice();
			if (filtered.length < seqLen + 1) {
				setError('Not enough data for prediction in the selected month range.');
				setLoading(false);
				return;
			}
			const records = filtered
				.slice()
				.sort((a: any, b: any) => {
					const dateA = parseRecordDate(a)?.valueOf() || 0;
					const dateB = parseRecordDate(b)?.valueOf() || 0;
					return dateA - dateB;
				});

			// Extract series for each metric
			const tempSeries = records.map((d: any) => Number(d.temperature || 0));
			const oxygenSeries = records.map((d: any) => Number(d.oxygen || 0));
			const salinitySeries = records.map((d: any) => Number(d.salinity || 0));
			const aciditySeries = records.map((d: any) => Number(d.acidity || 0));

			// Dynamic import TensorFlow.js
			const tf: any = await import('@tensorflow/tfjs');

			// Predict for each metric
			const totalSteps = epochs * 4;
			let completedSteps = 0;
			const etaStart = performance.now();
			const onStep = () => {
				completedSteps += 1;
				const percent = Math.min(100, Math.round((completedSteps / totalSteps) * 100));
				setProgressPercent(percent);
				const elapsed = performance.now() - etaStart;
				if (completedSteps > 0) {
					const estimateTotal = (elapsed / completedSteps) * totalSteps;
					setEtaMs(Math.max(0, estimateTotal - elapsed));
				}
			};

			setProgressLabel('Temperature');
			const predictedTemp = await predictMetric(tf, tempSeries, onStep);
			setProgressLabel('Oxygen');
			const predictedOxygen = await predictMetric(tf, oxygenSeries, onStep);
			setProgressLabel('Salinity');
			const predictedSalinity = await predictMetric(tf, salinitySeries, onStep);
			setProgressLabel('Acidity');
			const predictedAcidity = await predictMetric(tf, aciditySeries, onStep);

			// Fuzzy classification for each metric
			const tempFuzzy = classifyFuzzy(predictedTemp[0], tempSeries);
			const oxygenFuzzy = classifyFuzzy(predictedOxygen[0], oxygenSeries);
			const salinityFuzzy = classifyFuzzy(predictedSalinity[0], salinitySeries);
			const acidityFuzzy = classifyFuzzy(predictedAcidity[0], aciditySeries);

			// Format data for existing chart components
			const actualData: Data['actual'] = {
				temperature: tempSeries,
				oxygen: oxygenSeries,
				salinity: salinitySeries,
				acidity: aciditySeries,
			};
			const predictedData: Data['predicted'] = {
				temperature: predictedTemp,
				oxygen: predictedOxygen,
				salinity: predictedSalinity,
				acidity: predictedAcidity,
			};
			const forecastDates = getForecastDates(records, predictedTemp.length, range?.[1] || null);
			const warnings = buildPredictionWarnings(forecastDates, predictedData, actualData);
			const formattedData: Data = {
				actual: actualData,
				predicted: predictedData,
				quality: {
					temperature: {
						category: tempFuzzy.label,
						description: `Degree: ${Object.entries(tempFuzzy.degrees).map(([k, v]) => `${k}: ${(v as number).toFixed(2)}`).join(', ')}`,
					},
					oxygen: {
						category: oxygenFuzzy.label,
						description: `Degree: ${Object.entries(oxygenFuzzy.degrees).map(([k, v]) => `${k}: ${(v as number).toFixed(2)}`).join(', ')}`,
					},
					salinity: {
						category: salinityFuzzy.label,
						description: `Degree: ${Object.entries(salinityFuzzy.degrees).map(([k, v]) => `${k}: ${(v as number).toFixed(2)}`).join(', ')}`,
					},
					acidity: {
						category: acidityFuzzy.label,
						description: `Degree: ${Object.entries(acidityFuzzy.degrees).map(([k, v]) => `${k}: ${(v as number).toFixed(2)}`).join(', ')}`,
					},
				},
				forecastDates,
				warnings,
			};

			setData(formattedData);
			setProcessMs(performance.now() - startTime);
			setEtaMs(0);
		} catch (err: any) {
			console.error(err);
			setError(String(err.message || err));
		}
		setLoading(false);
	}

	async function predictMetric(
		tf: any,
		series: number[],
		onStep: () => void
	): Promise<number[]> {
		const { scaled, min, max } = normalize(series);
		const { xs, ys } = createSequences(scaled, seqLen);

		const xTensor = tf.tensor3d(xs.map((s: number[]) => s.map((v: number) => [v])));
		const yTensor = tf.tensor2d(ys.map((v: number) => [v]));

		const model = tf.sequential();
		model.add(tf.layers.lstm({ units: 32, inputShape: [seqLen, 1], returnSequences: false }));
		model.add(tf.layers.dense({ units: 1 }));
		model.compile({ optimizer: tf.train.adam(0.01), loss: 'meanSquaredError' });

		await model.fit(xTensor, yTensor, {
			epochs,
			batchSize: 16,
			verbose: 0,
			callbacks: {
				onEpochEnd: async () => {
					onStep();
				},
			},
		});

		const lastSeq = scaled.slice(scaled.length - seqLen);
		const predSeries: number[] = [];
		let rolling = lastSeq.slice();
		const lastActual = series[series.length - 1] ?? 0;
		const meanActual = series.reduce((sum, v) => sum + v, 0) / Math.max(series.length, 1);
		const variance =
			series.reduce((sum, v) => sum + Math.pow(v - meanActual, 2), 0) / Math.max(series.length, 1);
		const stdActual = Math.sqrt(variance || 0);
		let prevPred = denormalize(rolling[rolling.length - 1], min, max);

		for (let i = 0; i < 5; i++) {
			const tIn = tf.tensor3d([rolling.map((v: number) => [v])]);
			const p = (model.predict(tIn) as any).dataSync()[0];
			const den = denormalize(p, min, max);
			const trend = den - prevPred;
			const features = [lastActual, meanActual, stdActual, den, trend];
			const xgbDelta = xgbPredict(features);
			const blended = den + xgbDelta;
			predSeries.push(Number(blended.toFixed(3)));
			prevPred = den;
			rolling = rolling.slice(1);
			rolling.push(p);
			tIn.dispose();
		}

		xTensor.dispose();
		yTensor.dispose();
		model.dispose();

		return predSeries;
	}

	const getColor = (category: string) => {
		if (category.toLowerCase().includes('buruk')) return 'bg-red-500';
		if (category.toLowerCase().includes('baik')) return 'bg-green-500';
		if (category.toLowerCase().includes('normal') || category.toLowerCase().includes('cukup') || category.toLowerCase().includes('memadai')) return 'bg-blue-500';
		return 'bg-gray-500';
	};

	return (
		<div className="container mx-auto p-4">
			<Link href="/dashboard/ponds">
				<button className="text-2xl font-bold text-red-600">
					<ArrowLeftOutlined />
				</button>
			</Link>

			<div className="my-6 p-6 bg-white rounded-xl shadow">
				<h2 className="text-2xl font-bold mb-4">Water Quality Prediction (LSTM + XGBoost)</h2>
				<div className="flex flex-col md:flex-row gap-4 items-start md:items-center">
					<Button type="primary" onClick={runPrediction} disabled={!pool_id || loading}>
						Run Prediction
					</Button>
				</div>

				<div className="mt-2 text-sm text-gray-600">Data range: {cachedRangeLabel}</div>

				{loading && (
					<div className="mt-4">
						<div className="flex items-center gap-4">
							<Spin /> <span>Running LSTM + XGBoost prediction...</span>
						</div>
						<div className="mt-3">
							<Progress percent={progressPercent} size="small" />
							{progressLabel && (
								<div className="mt-1 text-xs text-gray-500">
									Training: {progressLabel}
									{etaMs !== null ? ` | ETA: ${formatDuration(etaMs)}` : ''}
								</div>
							)}
						</div>
					</div>
				)}

				{!loading && processMs !== null && data && (
					<div className="mt-2 text-sm text-gray-600">Processing time: {formatDuration(processMs)}</div>
				)}

				{error && <Alert type="error" message={error} className="mt-4" />}
			</div>

			{!loading && data && (
				<>
					<div className="px-2 md:px-4 pb-4">
						<div
							className={`rounded-lg shadow-sm p-4 border ${
								data.warnings.length > 0
									? 'bg-orange-50 border-orange-200'
									: 'bg-green-50 border-green-200'
							}`}
						>
							<div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2">
								<div>
									<p
										className={`text-xs font-semibold uppercase tracking-wide ${
											data.warnings.length > 0 ? 'text-orange-700' : 'text-green-700'
										}`}
									>
										{data.warnings.length > 0 ? 'Peringatan Prediksi' : 'Status Prediksi Aman'}
									</p>
									<h3 className="text-base md:text-lg font-bold text-gray-900">
										{data.warnings.length > 0
											? `${data.warnings.length} hari berpotensi bermasalah`
											: 'Tidak ada parameter yang melewati batas pada periode prediksi'}
									</h3>
								</div>
								{data.forecastDates.length > 0 && (
									<div className="text-xs md:text-sm text-gray-600">
										Periode: {getCompactForecastDate(data.forecastDates[0])} -{' '}
										{getCompactForecastDate(data.forecastDates[data.forecastDates.length - 1])}
									</div>
								)}
							</div>

							{data.warnings.length > 0 && (
								<div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-2">
									{data.warnings.map((warning) => (
										<div
											key={warning.date}
											className="rounded-md bg-white border border-orange-100 p-3"
										>
											<div className="flex items-center justify-between gap-2">
												<p className="text-sm font-bold text-gray-900 leading-tight">
													{formatForecastDate(warning.date)}
												</p>
												<span className="shrink-0 text-[11px] font-semibold text-orange-700 bg-orange-100 rounded-full px-2 py-0.5">
													{warning.dayLabel}
												</span>
											</div>
											<div className="mt-2 space-y-1.5">
												{warning.issues.map((issue) => (
													<div
														key={`${warning.date}-${issue.parameter}`}
														className={`rounded px-2 py-1.5 ${
															issue.severity === 'danger'
																? 'bg-red-50 text-red-800'
																: 'bg-yellow-50 text-yellow-800'
														}`}
													>
														<div className="flex items-center justify-between gap-2">
															<span className="text-sm font-semibold">{issue.parameter}</span>
															<span className="text-xs font-semibold">
																{issue.value.toFixed(2)}
																{issue.unit ? ` ${issue.unit}` : ''}
															</span>
														</div>
														<p className="text-[11px] leading-snug mt-0.5">
															{issue.message}. Batas aman: {issue.limitText}. Kategori:{' '}
															{issue.category}.
														</p>
													</div>
												))}
											</div>
										</div>
									))}
								</div>
							)}
						</div>
					</div>

					<div className="grid grid-cols-1 md:grid-cols-2 gap-6 px-4 pb-8">
						<div className="bg-white rounded-xl shadow p-4">
							<h1 className="text-2xl font-bold mb-4">Acidity Levels</h1>
							<ChartAcidisity data={data} />
							<div className={`rounded p-4 text-white mt-4 ${getColor(data.quality.acidity.category)}`}>
								<p className="text-2xl font-bold">{data.quality.acidity.category}</p>
								<p className="text-sm">{data.quality.acidity.description}</p>
							</div>
						</div>
						<div className="bg-white rounded-xl shadow p-4">
							<h1 className="text-2xl font-bold mb-4">Temperature Levels</h1>
							<ChartTemperature data={data} />
							<div className={`rounded p-4 text-white mt-4 ${getColor(data.quality.temperature.category)}`}>
								<p className="text-2xl font-bold">{data.quality.temperature.category}</p>
								<p className="text-sm">{data.quality.temperature.description}</p>
							</div>
						</div>
						<div className="bg-white rounded-xl shadow p-4">
							<h1 className="text-2xl font-bold mb-4">Salinity Levels</h1>
							<ChartSalinity data={data} />
							<div className={`rounded p-4 text-white mt-4 ${getColor(data.quality.salinity.category)}`}>
								<p className="text-2xl font-bold">{data.quality.salinity.category}</p>
								<p className="text-sm">{data.quality.salinity.description}</p>
							</div>
						</div>
						<div className="bg-white rounded-xl shadow p-4">
							<h1 className="text-2xl font-bold mb-4">Oxygen Levels</h1>
							<ChartOxygen data={data} />
							<div className={`rounded p-4 text-white mt-4 ${getColor(data.quality.oxygen.category)}`}>
								<p className="text-2xl font-bold">{data.quality.oxygen.category}</p>
								<p className="text-sm">{data.quality.oxygen.description}</p>
							</div>
						</div>
					</div>
				</>
			)}
		</div>
	);
}

export default DashboardPrediction;
