import mongoose from 'mongoose';

const SectionSchema = new mongoose.Schema({
  id: { type: String, required: true },
  title: { type: String, required: true },
  rating: { type: String, enum: ['', 'bien', 'regular', 'mal'], default: '' },
  note: { type: String, default: '' }
}, { _id: false });

const ReportSectionSchema = new mongoose.Schema({
  title: { type: String, default: '' },
  rating: { type: String, default: '' },
  text: { type: String, default: '' }
}, { _id: false });

const TechnicianDiagnosisSchema = new mongoose.Schema({
  companyId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  saleId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  plate: { type: String, default: '', uppercase: true, trim: true },
  technicianName: { type: String, default: '', uppercase: true, trim: true },
  mileage: { type: Number, default: null },
  sections: { type: [SectionSchema], default: [] },
  generalNote: { type: String, default: '' },
  status: { type: String, enum: ['draft', 'submitted', 'published'], default: 'draft', index: true },
  report: {
    headline: { type: String, default: '' },
    vehicleLine: { type: String, default: '' },
    sections: { type: [ReportSectionSchema], default: [] },
    summary: { type: String, default: '' },
    recommendations: { type: [String], default: [] },
    generatedAt: { type: Date, default: null }
  },
  reviewNote: { type: String, default: '' },
  submittedAt: { type: Date, default: null },
  publishedAt: { type: Date, default: null }
}, { timestamps: true });

TechnicianDiagnosisSchema.index({ companyId: 1, saleId: 1 }, { unique: true });

export default mongoose.model('TechnicianDiagnosis', TechnicianDiagnosisSchema);
