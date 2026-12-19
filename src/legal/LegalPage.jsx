import { Brand } from '../phone/ProductUI';

// One legal document (privacyPolicy.js or terms.js): title, effective date,
// intro, then each section's heading, paragraphs and lists. The Help page
// (support.js) has no effective date, so the date line is left out.
export default function LegalPage({ doc, effectiveDate }) {
  return (
    <main className="phone legal-page">
      <div className="scroll">
        <Brand />
        <article className="legal-body">
          <h1 className="screen-title">{doc.title}</h1>
          {effectiveDate && <p className="legal-date">Effective {effectiveDate}</p>}
          {doc.intro.map((text) => <p key={text}>{text}</p>)}
          {doc.sections.map((section) => (
            <section key={section.heading}>
              <h2>{section.heading}</h2>
              {section.body.map((block, i) => (
                typeof block === 'string'
                  ? <p key={block}>{block}</p>
                  : (
                    <ul key={`list-${i}`}>
                      {block.list.map((item) => <li key={item}>{item}</li>)}
                    </ul>
                  )
              ))}
            </section>
          ))}
        </article>
      </div>
    </main>
  );
}
