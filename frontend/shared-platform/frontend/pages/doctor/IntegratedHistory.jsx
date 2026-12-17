import React from 'react';

const labels = {
  records: 'Clinical records and prescriptions',
  assessments: 'Assessments and therapy',
  encounters: 'Consultation history',
  uploads: 'Medical reports',
  timeline: 'Longitudinal history'
};

const label = key => String(key)
  .replace(/([a-z])([A-Z])/g, '$1 $2')
  .replace(/_/g, ' ')
  .replace(/^./, c => c.toUpperCase());

const hidden = new Set([
  'patientId', 'patient_id',
  'userId', 'user_id',
  'grantId', 'consentId',
  'permissionId', 'token',
  'password', 'password_hash',
  'storagePath', 'storage_path'
]);

function Fields({ value }) {
  if (value === null || value === undefined || value === '') {
    return <span style={{color:'#64748b'}}>Not recorded</span>;
  }

  if (Array.isArray(value)) {
    return value.length ? (
      <div style={{display:'grid',gap:8}}>
        {value.map((item,i) => (
          <div key={i} style={{padding:8,borderLeft:'2px solid #cbd5e1'}}>
            <Fields value={item}/>
          </div>
        ))}
      </div>
    ) : <span>No entries</span>;
  }

  if (typeof value === 'object') {
    return (
      <div style={{display:'grid',gap:10}}>
        {Object.entries(value)
          .filter(([key]) => !hidden.has(key))
          .map(([key,item]) => (
            <div key={key}>
              <div style={{
                fontSize:12,fontWeight:600,
                color:'#64748b',marginBottom:3
              }}>{label(key)}</div>
              <Fields value={item}/>
            </div>
          ))}
      </div>
    );
  }

  return <span style={{
    whiteSpace:'pre-wrap',
    overflowWrap:'anywhere'
  }}>{String(value)}</span>;
}

export default function IntegratedHistory({data}) {
  if (!data || data.available !== true ||
      data.readOnly !== true) return null;

  const source = data.sourceService === 'ayurveda'
    ? 'Ayurveda' : 'Yoga & Naturopathy';

  return (
    <section style={{
      marginTop:24,padding:20,
      border:'1px solid #dbe4df',
      borderRadius:14,background:'#f8faf9'
    }}>
      <header style={{
        background:'#176447',color:'white',
        padding:20,borderRadius:12
      }}>
        <div style={{fontSize:12,letterSpacing:1}}>
          INTEGRATED PATIENT WORKSPACE
        </div>
        <h2 style={{margin:'10px 0'}}>
          {data.name || 'Patient health record'}
        </h2>
        <div>Health ID: {data.healthId}</div>
        <div style={{marginTop:8,fontSize:13}}>
          {source} · Consent-authorized · Read-only
        </div>
      </header>

      {data.partial && (
        <p style={{color:'#92400e'}}>
          Some clinical services are temporarily unavailable.
        </p>
      )}

      <div style={{
        display:'grid',
        gridTemplateColumns:'repeat(auto-fit,minmax(140px,1fr))',
        gap:10,margin:'20px 0'
      }}>
        {Object.entries(labels).map(([key,title]) => (
          <div key={key} style={{
            background:'white',padding:14,
            border:'1px solid #dbe4df',borderRadius:10
          }}>
            <strong style={{fontSize:26,color:'#176447'}}>
              {Array.isArray(data[key]) ? data[key].length : '—'}
            </strong>
            <div style={{fontSize:12,marginTop:6}}>{title}</div>
          </div>
        ))}
      </div>

      {Object.entries(labels).map(([key,title]) => {
        const items = Array.isArray(data[key]) ? data[key] : [];

        return (
          <section key={key} style={{marginTop:24}}>
            <h3 style={{color:'#176447'}}>{title}</h3>

            {!items.length && (
              <p style={{color:'#64748b'}}>
                {data.partial
                  ? 'No entries returned; history may be incomplete.'
                  : 'No records available in this category.'}
              </p>
            )}

            {items.map((item,i) => (
              <article key={i} style={{
                background:'white',
                border:'1px solid #dbe4df',
                borderRadius:10,padding:16,
                marginBottom:12
              }}>
                <div style={{
                  display:'flex',justifyContent:'space-between',
                  gap:8,marginBottom:12,flexWrap:'wrap'
                }}>
                  <strong>
                    {item.title || item.partLabel ||
                     item.recordType || `${title} ${i+1}`}
                  </strong>
                  <span style={{
                    background:'#e8f4ed',color:'#176447',
                    borderRadius:5,padding:'3px 8px',fontSize:12
                  }}>{source}</span>
                </div>
                <Fields value={item}/>
              </article>
            ))}
          </section>
        );
      })}
    </section>
  );
}
