import mongoose from 'mongoose';

const CompanySchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, lowercase: true, trim: true, unique: true },
    passwordHash: { type: String, required: true },
    active: { type: Boolean, default: true },
    publicCatalogEnabled: { type: Boolean, default: false },

    features: {
      type: Object,
      default: {}
    },

    featureOptions: {
      type: Object,
      default: {
        inventario: {
          ingresoVehiculo: true,
          ingresoCompra: true,
          marketplace: true,
          publicCatalogFields: true
        },
        ventas: {
          importarCotizacion: true,
          ordenesTrabajo: true
        },
        precios: {
          importarCSV: true
        },
        templates: {
          duplicar: true,
          activar: true
        }
      }
    },

    restrictions: {
      type: Object,
      default: {}
    },

    bossPortal: {
      enabled: { type: Boolean, default: false },
      username: { type: String, default: '', trim: true, lowercase: true },
      passwordHash: { type: String, default: '' },
      allowedSupplierIds: {
        type: [String],
        default: []
      }
    },

    // Qué ve el cliente en el portal público (placa + teléfono)
    customerPortal: {
      showHistory: { type: Boolean, default: true },
      showPrices: { type: Boolean, default: true },
      showTechnician: { type: Boolean, default: true },
      showDiagnostics: { type: Boolean, default: true }
    },

    // Compartir base de datos: desde la empresa principal, se pueden agregar múltiples empresas secundarias
    // Cuando se comparte BD, se comparte TODA la data (ventas, calendario, inventario, clientes, etc.)
    sharedDatabaseConfig: {
      // Empresas que comparten la BD de esta empresa (solo para empresa principal)
      sharedWith: [{
        companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true }
      }],
      // Si esta empresa es secundaria, referencia a la empresa principal
      sharedFrom: {
        companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', default: null }
      }
    },
    
    // DEPRECATED: Mantener por compatibilidad, pero usar sharedDatabaseConfig
    sharedDatabaseId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Company',
      default: null
    },

    passwordResetTokenHash: { type: String, default: '' },
    passwordResetExpires: { type: Date, default: null },

    technicians: {
      type: [{
        name: { type: String, required: true, trim: true },
        identification: { type: String, default: '', trim: true },
        basicSalary: { type: Number, default: null }, // Salario básico mensual
        workHoursPerMonth: { type: Number, default: null }, // Horas de trabajo por mes
        basicSalaryPerDay: { type: Number, default: null }, // Salario básico por día
        contractType: { type: String, default: '', trim: true }, // Tipo de contrato
        receivesLaborCommission: { type: Boolean, default: true }, // Si gana % de mano de obra
        isAppointmentTechnician: { type: Boolean, default: false }, // Solo agenda citas
        appointmentColor: { type: String, default: '#2563EB', trim: true } // Color fijo para agenda
      }],
      default: []
    },

    preferences: {
      laborPercents: { type: [Number], default: [30, 40, 50] },
      laborKinds: { type: [String], default: ['MOTOR', 'SUSPENSION', 'FRENOS'] },
      whatsAppNumber: { type: String, default: '' },
      calendar: {
        address: { type: String, default: '' },
        mapsLink: { type: String, default: '' }
      },
      postServiceMessage: {
        ratingLink: { type: String, default: '' },
        ratingQrImageUrl: { type: String, default: '' }
      }
    }
  },
  { timestamps: true }
);

export default mongoose.model('Company', CompanySchema);
