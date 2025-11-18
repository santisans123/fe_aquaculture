// pages/predict/[poolsId].tsx - Updated with TensorFlow.js LSTM and Fuzzy Logic
import React, { useState } from 'react';
import { useRouter } from 'next/router';
import { DatePicker, Button, Spin, Alert } from 'antd';
import { Monitoring } from '@/services';
import { classifyFuzzy } from '../../../utils/Fuzzy';
import ChartAcidisity from '../../../components/Chart/ChartAcidicity';
import ChartOxygen from '../../../components/Chart/ChartOxygen';
import ChartTemperature from '../../../components/Chart/ChartTemperature';
import ChartSalinity from '../../../components/Chart/ChartSalinity';
import Link from 'next/link';
import ArrowLeftOutlined from '@ant-design/icons/lib/icons/ArrowLeftOutlined';

const { RangePicker } = DatePicker;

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
}

const seqLen = 3; // sequence length for LSTM

function formatDate(d: Date) {
	return d.toISOString().split('T')[0];
}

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

function DashboardPrediction() {
	const router = useRouter();
	const { pool_id } = router.query;
	const [range, setRange] = useState<[any, any] | null>(null);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [data, setData] = useState<Data | null>(null);

	async function runPrediction() {
		if (!pool_id) return;
		if (!range || !range[0] || !range[1]) {
			setError('Pilih rentang tanggal terlebih dahulu');
			return;
		}

		setLoading(true);
		setError(null);
		setData(null);

		try {
			const from = formatDate(range[0].toDate ? range[0].toDate() : new Date(range[0]));
			const to = formatDate(range[1].toDate ? range[1].toDate() : new Date(range[1]));

			const res = await Monitoring.getAllMonitoring({
				isNotify: false,
				poolsId: pool_id as string,
				from,
				to,
				limit: 9999,
				page: 1,
				newestTime: 'false',
			});

			if (!res || !res.data || res.data.length < seqLen + 1) {
				setError('Data tidak cukup untuk prediksi. Pilih rentang tanggal lebih panjang.');
				setLoading(false);
				return;
			}

			const records = res.data.slice().sort((a: any, b: any) =>
				new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
			);

			// Extract series for each metric
			const tempSeries = records.map((d: any) => Number(d.temperature || 0));
			const oxygenSeries = records.map((d: any) => Number(d.oxygen || 0));
			const salinitySeries = records.map((d: any) => Number(d.salinity || 0));
			const aciditySeries = records.map((d: any) => Number(d.acidity || 0));

			// Dynamic import TensorFlow.js
			const tf: any = await import('@tensorflow/tfjs');

			// Predict for each metric
			const predictedTemp = await predictMetric(tf, tempSeries);
			const predictedOxygen = await predictMetric(tf, oxygenSeries);
			const predictedSalinity = await predictMetric(tf, salinitySeries);
			const predictedAcidity = await predictMetric(tf, aciditySeries);

			// Fuzzy classification for each metric
			const tempFuzzy = classifyFuzzy(predictedTemp[0], tempSeries);
			const oxygenFuzzy = classifyFuzzy(predictedOxygen[0], oxygenSeries);
			const salinityFuzzy = classifyFuzzy(predictedSalinity[0], salinitySeries);
			const acidityFuzzy = classifyFuzzy(predictedAcidity[0], aciditySeries);

			// Format data for existing chart components
			const formattedData: Data = {
				actual: {
					temperature: tempSeries,
					oxygen: oxygenSeries,
					salinity: salinitySeries,
					acidity: aciditySeries,
				},
				predicted: {
					temperature: predictedTemp,
					oxygen: predictedOxygen,
					salinity: predictedSalinity,
					acidity: predictedAcidity,
				},
				quality: {
					temperature: {
						category: tempFuzzy.label,
						description: `Derajat: ${Object.entries(tempFuzzy.degrees).map(([k, v]) => `${k}: ${(v as number).toFixed(2)}`).join(', ')}`,
					},
					oxygen: {
						category: oxygenFuzzy.label,
						description: `Derajat: ${Object.entries(oxygenFuzzy.degrees).map(([k, v]) => `${k}: ${(v as number).toFixed(2)}`).join(', ')}`,
					},
					salinity: {
						category: salinityFuzzy.label,
						description: `Derajat: ${Object.entries(salinityFuzzy.degrees).map(([k, v]) => `${k}: ${(v as number).toFixed(2)}`).join(', ')}`,
					},
					acidity: {
						category: acidityFuzzy.label,
						description: `Derajat: ${Object.entries(acidityFuzzy.degrees).map(([k, v]) => `${k}: ${(v as number).toFixed(2)}`).join(', ')}`,
					},
				},
			};

			setData(formattedData);
		} catch (err: any) {
			console.error(err);
			setError(String(err.message || err));
		}
		setLoading(false);
	}

	async function predictMetric(tf: any, series: number[]): Promise<number[]> {
		const { scaled, min, max } = normalize(series);
		const { xs, ys } = createSequences(scaled, seqLen);

		const xTensor = tf.tensor3d(xs.map((s: number[]) => s.map((v: number) => [v])));
		const yTensor = tf.tensor2d(ys.map((v: number) => [v]));

		const model = tf.sequential();
		model.add(tf.layers.lstm({ units: 32, inputShape: [seqLen, 1], returnSequences: false }));
		model.add(tf.layers.dense({ units: 1 }));
		model.compile({ optimizer: tf.train.adam(0.01), loss: 'meanSquaredError' });

		await model.fit(xTensor, yTensor, { epochs: 30, batchSize: 16, verbose: 0 });

		const lastSeq = scaled.slice(scaled.length - seqLen);
		const predSeries: number[] = [];
		let rolling = lastSeq.slice();

		for (let i = 0; i < 5; i++) {
			const tIn = tf.tensor3d([rolling.map((v: number) => [v])]);
			const p = (model.predict(tIn) as any).dataSync()[0];
			const den = denormalize(p, min, max);
			predSeries.push(Number(den.toFixed(3)));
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
				<h2 className="text-2xl font-bold mb-4">Prediksi Kualitas Air (LSTM + Fuzzy)</h2>
				<div className="flex flex-col md:flex-row gap-4 items-start md:items-center">
					<RangePicker onChange={(vals) => setRange(vals as any)} />
					<Button type="primary" onClick={runPrediction} disabled={!pool_id}>
						Jalankan Prediksi
					</Button>
				</div>

				{loading && (
					<div className="mt-4 flex items-center gap-4">
						<Spin /> <span>Melatih model LSTM dan membuat prediksi...</span>
					</div>
				)}

				{error && <Alert type="error" message={error} className="mt-4" />}
			</div>

			{!loading && data && (
				<>
					<div className="mb-8">
						<h1 className="text-3xl font-bold">Acidity Levels</h1>
						<ChartAcidisity data={data} />
						<div className={`rounded p-4 text-white ${getColor(data.quality.acidity.category)}`}>
							<p className="text-3xl font-bold">{data.quality.acidity.category}</p>
							<p className="text-lg">{data.quality.acidity.description}</p>
						</div>
					</div>
					<div className="mb-8">
						<h1 className="text-3xl font-bold">Temperature Levels</h1>
						<ChartTemperature data={data} />
						<div className={`rounded p-4 text-white ${getColor(data.quality.temperature.category)}`}>
							<p className="text-3xl font-bold">{data.quality.temperature.category}</p>
							<p className="text-lg">{data.quality.temperature.description}</p>
						</div>
					</div>
					<div className="mb-8">
						<h1 className="text-3xl font-bold">Salinity Levels</h1>
						<ChartSalinity data={data} />
						<div className={`rounded p-4 text-white ${getColor(data.quality.salinity.category)}`}>
							<p className="text-3xl font-bold">{data.quality.salinity.category}</p>
							<p className="text-lg">{data.quality.salinity.description}</p>
						</div>
					</div>
					<div className="mb-8">
						<h1 className="text-3xl font-bold">Oxygen Levels</h1>
						<ChartOxygen data={data} />
						<div className={`rounded p-4 text-white ${getColor(data.quality.oxygen.category)}`}>
							<p className="text-3xl font-bold">{data.quality.oxygen.category}</p>
							<p className="text-lg">{data.quality.oxygen.description}</p>
						</div>
					</div>
				</>
			)}
		</div>
	);
}

export default DashboardPrediction;
